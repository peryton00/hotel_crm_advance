use crate::error::AppError;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use uuid::Uuid;

pub const DEFAULT_EXPO_PUSH_URL: &str = "https://exp.host/--/api/v2/push/send";

#[derive(Debug, Clone, Deserialize)]
pub struct AssignWaiterRequest {
    #[serde(alias = "assigned_staff_id", alias = "server_staff_id")]
    pub assigned_waiter_id: Option<Uuid>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct CreateServiceRequestPayload {
    pub request_type: String,
    pub note: Option<String>,
    #[serde(default)]
    pub idempotency_key: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct SetDutyStatusRequest {
    pub is_on_duty: bool,
}

#[derive(Debug, Clone, Deserialize)]
pub struct DeletePushTokenRequest {
    #[serde(default)]
    pub push_token: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct ListServiceRequestsQuery {
    pub status: Option<String>,
    pub mine: Option<bool>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct RegisterPushTokenRequest {
    pub push_token: String,
    #[serde(default = "default_platform")]
    pub platform: String,
}

fn default_platform() -> String {
    "expo".to_string()
}

#[derive(Debug, Clone, Serialize, sqlx::FromRow)]
pub struct ServiceRequestRow {
    pub id: Uuid,
    pub restaurant_id: Uuid,
    pub table_id: Uuid,
    pub seating_session_id: Option<String>,
    pub assigned_waiter_id: Option<Uuid>,
    pub request_type: String,
    pub note: Option<String>,
    pub status: String,
    pub acknowledged_by: Option<Uuid>,
    pub created_at: chrono::DateTime<chrono::Utc>,
    pub updated_at: chrono::DateTime<chrono::Utc>,
    #[sqlx(default)]
    pub table_number: Option<String>,
}

pub fn normalize_customer_request_type(raw: &str) -> Result<&'static str, AppError> {
    match raw.trim().to_uppercase().as_str() {
        "CALL_WAITER" => Ok("CALL_WAITER"),
        "WATER" => Ok("WATER"),
        "CUTLERY" => Ok("CUTLERY"),
        "BILL" => Ok("BILL"),
        "CUSTOM" => Ok("CUSTOM"),
        _ => Err(AppError::BadRequest(
            "Unsupported service request_type. Must be CALL_WAITER, WATER, CUTLERY, BILL, or CUSTOM."
                .to_string(),
        )),
    }
}

pub fn service_request_notification_copy(
    request_type: &str,
    table_number: &str,
    note: Option<&str>,
) -> (String, String) {
    let title = match request_type {
        "ORDER_READY" => format!("Order Ready • Table {table_number}"),
        "BILL" => format!("Bill Requested • Table {table_number}"),
        "WATER" => format!("Water Requested • Table {table_number}"),
        "CUTLERY" => format!("Cutlery Requested • Table {table_number}"),
        "CUSTOM" => format!("Guest Request • Table {table_number}"),
        _ => format!("Call Waiter • Table {table_number}"),
    };
    let body = match note.map(str::trim).filter(|s| !s.is_empty()) {
        Some(n) => n.to_string(),
        None if request_type == "ORDER_READY" => {
            format!("Kitchen marked order ready for Table {table_number}")
        }
        None => format!("Table {table_number} needs assistance"),
    };
    (title, body)
}

pub fn dispatch_expo_push(tokens: Vec<String>, title: String, body: String, data: Value) {
    let tokens: Vec<String> = tokens
        .into_iter()
        .map(|t| t.trim().to_string())
        .filter(|t| !t.is_empty())
        .collect();
    if tokens.is_empty() {
        return;
    }
    let url = std::env::var("EXPO_PUSH_URL")
        .ok()
        .filter(|v| !v.trim().is_empty())
        .unwrap_or_else(|| DEFAULT_EXPO_PUSH_URL.to_string());

    tokio::spawn(async move {
        if let Err(err) = send_expo_push_to_url(&url, &tokens, &title, &body, &data).await {
            tracing::warn!("Expo push dispatch failed: {:?}", err);
        }
    });
}

pub async fn send_expo_push_to_url(
    url: &str,
    tokens: &[String],
    title: &str,
    body: &str,
    data: &Value,
) -> Result<(), reqwest::Error> {
    if tokens.is_empty() {
        return Ok(());
    }
    let messages: Vec<Value> = tokens
        .iter()
        .map(|token| {
            json!({
                "to": token,
                "sound": "default",
                "priority": "high",
                "title": title,
                "body": body,
                "data": data,
            })
        })
        .collect();

    let client = reqwest::Client::new();
    let _ = client.post(url).json(&messages).send().await?;
    Ok(())
}
