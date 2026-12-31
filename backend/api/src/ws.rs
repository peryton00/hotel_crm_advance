use crate::{auth::middleware::TenantContext, config::AppState, error::AppError};
use axum::extract::{
    ws::{Message, WebSocket, WebSocketUpgrade},
    FromRequestParts, State,
};
use axum::http::{header, HeaderMap, Request};
use axum::response::sse::{Event, KeepAlive, Sse};
use axum::response::IntoResponse;
use std::convert::Infallible;
use std::sync::{Arc, Mutex, OnceLock};
use tokio::sync::mpsc;
use tokio_stream::wrappers::ReceiverStream;
use tokio_stream::StreamExt as _;
use uuid::Uuid;

const CLIENT_QUEUE_CAP: usize = 128;

type WsClientList = Arc<Mutex<Vec<mpsc::Sender<Arc<str>>>>>;

static WS_CLIENTS: OnceLock<WsClientList> = OnceLock::new();

fn clients() -> &'static WsClientList {
    WS_CLIENTS.get_or_init(|| Arc::new(Mutex::new(Vec::new())))
}

/// Checks if any CRM / POS terminal or client is actively connected over WebSocket or SSE
pub fn has_active_crm_clients() -> bool {
    let mut list = clients().lock().unwrap();
    list.retain(|tx| !tx.is_closed());
    !list.is_empty()
}

/// Serialize `order` to JSON (tagging `"event": "ORDER_CREATED"` when absent) and broadcast
/// to all connected WebSocket & SSE clients. Dead senders are pruned automatically.
pub fn broadcast_new_order(order: &impl serde::Serialize) {
    if let Ok(mut val) = serde_json::to_value(order) {
        if let Some(obj) = val.as_object_mut() {
            obj.entry("event")
                .or_insert_with(|| serde_json::Value::String("ORDER_CREATED".to_string()));
        }
        if let Ok(json) = serde_json::to_string(&val) {
            broadcast_str(&json);
        }
    }
}

#[derive(Debug, Clone, serde::Serialize)]
pub struct TableStatusBroadcast {
    pub event: &'static str,
    pub table_id: Uuid,
    pub table_number: String,
    pub status: String,
    pub ordering_enabled: bool,
    pub seating_session_id: Option<Uuid>,
}

/// Broadcast real-time table status transition to all connected CRM POS terminals & customer phone tabs.
/// Normalizes `status` to UPPERCASE ("OCCUPIED", "AVAILABLE") so clients match consistently.
pub fn broadcast_table_status(
    table_id: Uuid,
    table_number: &str,
    status: &str,
    ordering_enabled: bool,
    seating_session_id: Option<Uuid>,
) {
    let payload = TableStatusBroadcast {
        event: "TABLE_STATUS_CHANGED",
        table_id,
        table_number: table_number.to_string(),
        status: status.to_uppercase(),
        ordering_enabled,
        seating_session_id,
    };
    if let Ok(json) = serde_json::to_string(&payload) {
        broadcast_str(&json);
    }
}

#[derive(Debug, Clone, serde::Serialize)]
pub struct RestaurantStatusBroadcast {
    pub event: &'static str,
    pub restaurant_id: Uuid,
    pub is_online: bool,
    pub status: &'static str,
}

pub fn broadcast_restaurant_status(restaurant_id: Uuid, is_online: bool) {
    let payload = RestaurantStatusBroadcast {
        event: "RESTAURANT_STATUS_CHANGED",
        restaurant_id,
        is_online,
        status: if is_online { "ONLINE" } else { "OFFLINE" },
    };
    if let Ok(json) = serde_json::to_string(&payload) {
        broadcast_str(&json);
    }
}

#[derive(Debug, Clone, serde::Serialize)]
pub struct ReservationBroadcast {
    pub event: &'static str,
    pub reservation: crate::models::customer::Reservation,
}

/// Broadcast new customer table reservation to connected POS & CRM terminals.
pub fn broadcast_new_reservation(reservation: &crate::models::customer::Reservation) {
    let payload = ReservationBroadcast {
        event: "RESERVATION_CREATED",
        reservation: reservation.clone(),
    };
    if let Ok(json) = serde_json::to_string(&payload) {
        broadcast_str(&json);
    }
}

#[derive(Debug, Clone, serde::Serialize)]
pub struct OrderStatusBroadcast {
    pub event: &'static str,
    pub order_id: Uuid,
    pub table_id: Option<Uuid>,
    pub table_number: Option<String>,
    pub status: String,
    pub payment_status: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub assigned_waiter_id: Option<String>,
    pub updated_at: chrono::DateTime<chrono::Utc>,
}

/// Broadcast real-time order status transition (CONFIRMED, IN_PREPARATION, READY, SERVED, COMPLETED, CANCELLED)
pub fn broadcast_order_status(
    order_id: Uuid,
    table_id: Option<Uuid>,
    table_number: Option<String>,
    status: &str,
    payment_status: Option<&str>,
) {
    broadcast_order_status_with_waiter(
        order_id,
        table_id,
        table_number,
        status,
        payment_status,
        None,
    );
}

/// Broadcast real-time order status transition tagged with the assigned/serving waiter ID.
pub fn broadcast_order_status_with_waiter(
    order_id: Uuid,
    table_id: Option<Uuid>,
    table_number: Option<String>,
    status: &str,
    payment_status: Option<&str>,
    assigned_waiter_id: Option<String>,
) {
    let payload = OrderStatusBroadcast {
        event: "ORDER_STATUS_CHANGED",
        order_id,
        table_id,
        table_number,
        status: status.to_uppercase(),
        payment_status: payment_status.map(|s| s.to_uppercase()),
        assigned_waiter_id,
        updated_at: chrono::Utc::now(),
    };
    if let Ok(json) = serde_json::to_string(&payload) {
        broadcast_str(&json);
    }
}

#[derive(Debug, Clone, serde::Serialize)]
pub struct MenuAvailabilityBroadcast {
    pub event: &'static str,
    pub item_id: Uuid,
    pub is_available: bool,
    pub updated_at: chrono::DateTime<chrono::Utc>,
}

/// Broadcast 86'd / item stock availability changes to online customer menus & POS terminals
pub fn broadcast_menu_availability(item_id: Uuid, is_available: bool) {
    let payload = MenuAvailabilityBroadcast {
        event: "MENU_AVAILABILITY_CHANGED",
        item_id,
        is_available,
        updated_at: chrono::Utc::now(),
    };
    if let Ok(json) = serde_json::to_string(&payload) {
        broadcast_str(&json);
    }
}

/// Broadcast waiter on-duty / off-duty status changes to Admin CRM & LAN terminals
pub fn broadcast_staff_duty_changed(staff_id: &str, is_on_duty: bool) {
    let payload = serde_json::json!({
        "event": "STAFF_DUTY_CHANGED",
        "staff_id": staff_id,
        "is_on_duty": is_on_duty,
        "updated_at": chrono::Utc::now(),
    });
    if let Ok(json) = serde_json::to_string(&payload) {
        broadcast_str(&json);
    }
}

#[derive(Debug, Clone, serde::Serialize)]
pub struct ServiceRequestBroadcast {
    pub event: &'static str,
    pub service_request: serde_json::Value,
}

pub fn broadcast_service_request_created(service_request: &impl serde::Serialize) {
    if let Ok(val) = serde_json::to_value(service_request) {
        let payload = ServiceRequestBroadcast {
            event: "SERVICE_REQUEST_CREATED",
            service_request: val,
        };
        if let Ok(json) = serde_json::to_string(&payload) {
            broadcast_str(&json);
        }
    }
}

pub fn broadcast_service_request_updated(service_request: &impl serde::Serialize) {
    if let Ok(val) = serde_json::to_value(service_request) {
        let payload = ServiceRequestBroadcast {
            event: "SERVICE_REQUEST_UPDATED",
            service_request: val,
        };
        if let Ok(json) = serde_json::to_string(&payload) {
            broadcast_str(&json);
        }
    }
}

#[derive(Debug, Clone, serde::Serialize)]
pub struct TableWaiterAssignedBroadcast {
    pub event: &'static str,
    pub table_id: Uuid,
    pub table_number: String,
    pub seating_session_id: Option<String>,
    pub assigned_waiter_id: Option<Uuid>,
    pub updated_at: chrono::DateTime<chrono::Utc>,
}

pub fn broadcast_table_waiter_assigned(
    table_id: Uuid,
    table_number: &str,
    seating_session_id: Option<&str>,
    assigned_waiter_id: Option<Uuid>,
) {
    let payload = TableWaiterAssignedBroadcast {
        event: "TABLE_WAITER_ASSIGNED",
        table_id,
        table_number: table_number.to_string(),
        seating_session_id: seating_session_id.map(str::to_string),
        assigned_waiter_id,
        updated_at: chrono::Utc::now(),
    };
    if let Ok(json) = serde_json::to_string(&payload) {
        broadcast_str(&json);
    }
}

fn broadcast_str(order_json: &str) {
    let payload: Arc<str> = Arc::from(order_json);
    let mut list = clients().lock().unwrap();
    // Disconnect slow or closed subscribers rather than dropping individual events or growing unboundedly.
    list.retain(|tx| tx.try_send(Arc::clone(&payload)).is_ok());
}

pub async fn ws_handler(
    ws: WebSocketUpgrade,
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<impl IntoResponse, AppError> {
    let mut parts = staff_upgrade_parts(&headers)?;
    let staff = TenantContext::from_request_parts(&mut parts, &state).await?;
    let lifetime = session_lifetime(&staff);
    Ok(upgrade(ws, lifetime))
}

pub(crate) fn staff_upgrade_parts(
    headers: &HeaderMap,
) -> Result<axum::http::request::Parts, AppError> {
    // Browsers cannot set the Authorization header on a WebSocket upgrade.
    let token = headers
        .get(header::SEC_WEBSOCKET_PROTOCOL)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| {
            value
                .split(',')
                .find_map(|p| p.trim().strip_prefix("staff.jwt."))
        })
        .ok_or_else(|| AppError::Unauthorized("Staff session required".into()))?;
    let (mut parts, _) = Request::new(()).into_parts();
    parts.headers.insert(
        header::AUTHORIZATION,
        format!("Bearer {token}")
            .parse()
            .map_err(|_| AppError::Unauthorized("Invalid staff session".into()))?,
    );
    Ok(parts)
}

pub(crate) fn upgrade(ws: WebSocketUpgrade, lifetime: std::time::Duration) -> impl IntoResponse {
    ws.protocols(["pos.orders"])
        .on_upgrade(move |socket| async move {
            let _ = tokio::time::timeout(lifetime, handle_socket(socket)).await;
        })
}

fn session_lifetime(staff: &TenantContext) -> std::time::Duration {
    std::time::Duration::from_secs(
        (staff.user.claims.exp - chrono::Utc::now().timestamp()).clamp(0, 86400) as u64,
    )
}

async fn handle_socket(mut socket: WebSocket) {
    let (tx, mut rx) = mpsc::channel::<Arc<str>>(CLIENT_QUEUE_CAP);
    clients().lock().unwrap().push(tx);

    loop {
        tokio::select! {
            msg = rx.recv() => {
                match msg {
                    Some(text) => {
                        if socket.send(Message::Text(text.to_string())).await.is_err() {
                            break;
                        }
                    }
                    None => break,
                }
            }
            msg = socket.recv() => {
                match msg {
                    Some(Ok(_)) => {} // ignore client messages (pings, etc.)
                    _ => break,       // disconnect or error
                }
            }
        }
    }
}

/// SSE handler allowing clients or browsers with `EventSource` to receive live events
pub async fn sse_handler(
    staff: TenantContext,
) -> Sse<impl tokio_stream::Stream<Item = Result<Event, Infallible>>> {
    event_stream(session_lifetime(&staff))
}
pub(crate) fn event_stream(
    lifetime: std::time::Duration,
) -> Sse<impl tokio_stream::Stream<Item = Result<Event, Infallible>>> {
    let (tx, rx) = mpsc::channel::<Arc<str>>(CLIENT_QUEUE_CAP);
    clients().lock().unwrap().push(tx);

    let stream =
        futures_util::StreamExt::take_until(ReceiverStream::new(rx), tokio::time::sleep(lifetime))
            .map(|msg| Ok(Event::default().data(msg.as_ref())));

    Sse::new(stream).keep_alive(KeepAlive::default())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn broadcast_evicts_slow_subscriber_at_queue_cap() {
        let (tx, mut rx) = mpsc::channel::<Arc<str>>(CLIENT_QUEUE_CAP);
        clients().lock().unwrap().push(tx);

        for i in 0..=CLIENT_QUEUE_CAP {
            broadcast_str(&format!("{{\"seq\":{i}}}"));
        }

        let mut drained = 0;
        while rx.try_recv().is_ok() {
            drained += 1;
        }
        assert_eq!(drained, CLIENT_QUEUE_CAP);
        assert!(matches!(
            rx.try_recv(),
            Err(mpsc::error::TryRecvError::Disconnected)
        ));
    }
}
