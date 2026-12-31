use super::{bad, ok, record, snapshot, Response};
use crate::{
    error::AppError,
    models::table::{AssignTableStaffRequest, TransferTableRequest},
    push::{
        dispatch_expo_push, normalize_customer_request_type, service_request_notification_copy,
        AssignWaiterRequest, CreateServiceRequestPayload, DeletePushTokenRequest,
        ListServiceRequestsQuery, RegisterPushTokenRequest, SetDutyStatusRequest,
    },
    routes::order_routes::AssignOrderServerRequest,
    sqlite_staff::{identity, StaffState},
};
use axum::{
    body::Bytes,
    extract::{Path, Query, State},
    http::HeaderMap,
    response::{IntoResponse, Response as HttpResponse},
    routing::{delete, get, post, put},
    Json, Router,
};
use serde_json::{json, Value};
use sqlx::{SqliteConnection, SqlitePool};
use uuid::Uuid;

pub(super) fn routes() -> Router<StaffState> {
    Router::new()
        .route("/api/v1/tables/:id", delete(remove))
        .route("/api/v1/tables/:id/assign", put(assign))
        .route("/api/v1/tables/:id/assign-waiter", put(assign_waiter))
        .route("/api/v1/tables/:id/claim", post(claim_table))
        .route("/api/v1/tables/:id/release", post(release_table))
        .route("/api/v1/tables/transfer", post(transfer))
        .route("/api/v1/orders/:id/server", put(server))
        .route("/api/v1/orders/:id/assign-waiter", put(assign_order_waiter))
        .route(
            "/api/v1/public/tables/:tableId/service-request",
            post(public_service_request),
        )
        .route("/api/v1/service-requests", get(list_service_requests))
        .route(
            "/api/v1/service-requests/:id/ack",
            post(ack_service_request),
        )
        .route(
            "/api/v1/service-requests/:id/done",
            post(done_service_request),
        )
        .route(
            "/api/v1/staff/push-token",
            post(register_push_token).delete(delete_push_token),
        )
        .route("/api/v1/staff/duty-status", post(set_duty_status))
        .route("/api/v1/restaurants/heartbeat", post(heartbeat))
        .route("/api/v1/printer/list", get(printers))
        .route("/api/v1/printer/print", post(print))
        .route("/api/v1/system/open-external", post(external))
}
async fn heartbeat(State(s): State<StaffState>, h: HeaderMap) -> Response {
    let (_, _, _, rid) = identity(&s, &h).await?;
    ok(json!({"status":"online","restaurant_id":rid}))
}
async fn printers(State(s): State<StaffState>, h: HeaderMap) -> Result<HttpResponse, AppError> {
    identity(&s, &h).await?;
    Ok(Json(crate::printer::list_system_printers().await).into_response())
}
async fn print(
    State(s): State<StaffState>,
    h: HeaderMap,
    Json(req): Json<crate::printer::PrintEscposRequest>,
) -> Result<HttpResponse, AppError> {
    identity(&s, &h).await?;
    Ok(crate::printer::print_request(req).await.into_response())
}
async fn external(
    State(s): State<StaffState>,
    h: HeaderMap,
    Json(req): Json<crate::routes::OpenExternalRequest>,
) -> Result<HttpResponse, AppError> {
    identity(&s, &h).await?;
    Ok(crate::routes::open_external_request(req)
        .await
        .into_response())
}
async fn remove(State(s): State<StaffState>, h: HeaderMap, Path(id): Path<String>) -> Response {
    let rid = super::catalog_admin::manager(&s, &h).await?;
    if sqlx::query("DELETE FROM tables WHERE id=? AND restaurant_id=? AND status='AVAILABLE' AND NOT EXISTS(SELECT 1 FROM orders WHERE table_id=tables.id) AND NOT EXISTS(SELECT 1 FROM reservations WHERE table_id=tables.id)").bind(&id).bind(rid).execute(&s.pool).await?.rows_affected()==0{return Err(bad("Table is in use or has history"));}
    ok(json!({"deleted":true}))
}
async fn assign(
    State(s): State<StaffState>,
    h: HeaderMap,
    Path(id): Path<String>,
    Json(req): Json<AssignTableStaffRequest>,
) -> Response {
    let (_, _, _, rid) = identity(&s, &h).await?;
    let row=sqlx::query("UPDATE tables SET assigned_staff_id=?1 WHERE id=?2 AND restaurant_id=?3 AND (?1 IS NULL OR EXISTS(SELECT 1 FROM users WHERE id=?1 AND restaurant_id=?3 AND is_active=1)) RETURNING *").bind(req.assigned_staff_id.map(|v|v.to_string())).bind(id).bind(rid).fetch_optional(&s.pool).await?.ok_or_else(||bad("Unknown table or staff member"))?;
    ok(record(row)?)
}
async fn transfer(
    State(s): State<StaffState>,
    h: HeaderMap,
    Json(req): Json<TransferTableRequest>,
) -> Response {
    let (_, _, _, rid) = identity(&s, &h).await?;
    let from = req.from_table_id.to_string();
    let to = req.to_table_id.to_string();
    let mut tx = s.pool.begin_with("BEGIN IMMEDIATE").await?;
    let source = record(
        sqlx::query("SELECT * FROM tables WHERE id=? AND restaurant_id=? AND status='OCCUPIED'")
            .bind(&from)
            .bind(&rid)
            .fetch_optional(&mut *tx)
            .await?
            .ok_or_else(|| bad("Source table must be occupied"))?,
    )?;
    if sqlx::query("UPDATE tables SET status='OCCUPIED',active_order_id=?,current_seating_session_id=?,assigned_staff_id=?,ordering_enabled=? WHERE id=? AND restaurant_id=? AND status='AVAILABLE'").bind(source["active_order_id"].as_str()).bind(source["current_seating_session_id"].as_str()).bind(source["assigned_staff_id"].as_str()).bind(source["ordering_enabled"].as_bool().unwrap_or(true)).bind(&to).bind(&rid).execute(&mut *tx).await?.rows_affected()!=1{return Err(bad("Destination must be available"));}
    sqlx::query("UPDATE orders SET table_id=? WHERE table_id=? AND restaurant_id=? AND payment_status IN ('UNPAID','PARTIAL') AND status!='CANCELLED'").bind(&to).bind(&from).bind(&rid).execute(&mut *tx).await?;
    sqlx::query("UPDATE tables SET status='AVAILABLE',active_order_id=NULL,current_seating_session_id=NULL,assigned_staff_id=NULL WHERE id=?").bind(from).execute(&mut *tx).await?;
    tx.commit().await?;
    ok(json!({"transferred":true}))
}
async fn server(
    State(s): State<StaffState>,
    h: HeaderMap,
    Path(id): Path<String>,
    Json(req): Json<AssignOrderServerRequest>,
) -> Response {
    let (_, _, role, rid) = identity(&s, &h).await?;
    let mut tx = s.pool.begin_with("BEGIN IMMEDIATE").await?;
    let o = snapshot(&mut tx, &rid, &id).await?;
    if o["status"] == "COMPLETED" && role != "ADMIN" {
        let hash:Option<String>=sqlx::query_scalar("SELECT pin_hash FROM users WHERE restaurant_id=? AND role='ADMIN' AND is_active=1 LIMIT 1").bind(&rid).fetch_optional(&mut *tx).await?;
        if !hash.is_some_and(|v| {
            crate::routes::auth_routes::verify_password(
                &v,
                req.admin_password.as_deref().unwrap_or(""),
            )
        }) {
            return Err(AppError::Forbidden(
                "Administrator approval required".into(),
            ));
        }
    }
    if sqlx::query("UPDATE orders SET server_staff_id=?1 WHERE id=?2 AND (?1 IS NULL OR EXISTS(SELECT 1 FROM users WHERE id=?1 AND restaurant_id=?3 AND is_active=1))").bind(req.server_staff_id.map(|v|v.to_string())).bind(&id).bind(&rid).execute(&mut *tx).await?.rows_affected()==0{return Err(bad("Unknown staff member"));}
    let o = snapshot(&mut tx, &rid, &id).await?;
    tx.commit().await?;
    ok(o)
}

fn require_manager_role(role: &str) -> Result<(), AppError> {
    if !matches!(role.to_uppercase().as_str(), "ADMIN" | "MANAGER") {
        return Err(AppError::Forbidden("Admin or Manager role required".into()));
    }
    Ok(())
}

fn require_floor_role(role: &str) -> Result<(), AppError> {
    if !matches!(
        role.to_uppercase().as_str(),
        "ADMIN" | "MANAGER" | "CAPTAIN" | "WAITER" | "STAFF"
    ) {
        return Err(AppError::Forbidden(
            "Waiter, Captain, or Manager role required".into(),
        ));
    }
    Ok(())
}

async fn assign_waiter(
    State(s): State<StaffState>,
    h: HeaderMap,
    Path(id): Path<String>,
    Json(req): Json<AssignWaiterRequest>,
) -> Response {
    let (_, _, role, rid) = identity(&s, &h).await?;
    require_manager_role(&role)?;
    let waiter_str = req.assigned_waiter_id.map(|v| v.to_string());
    let row = sqlx::query(
        "UPDATE tables SET assigned_waiter_id=?1, updated_at=datetime('now') WHERE id=?2 AND restaurant_id=?3 AND (?1 IS NULL OR EXISTS(SELECT 1 FROM users WHERE id=?1 AND restaurant_id=?3 AND is_active=1)) RETURNING *",
    )
    .bind(&waiter_str)
    .bind(&id)
    .bind(&rid)
    .fetch_optional(&s.pool)
    .await?
    .ok_or_else(|| bad("Unknown table or staff member"))?;
    let val = record(row)?;
    if let Ok(tid) = Uuid::parse_str(&id) {
        crate::ws::broadcast_table_waiter_assigned(
            tid,
            val["table_number"].as_str().unwrap_or(""),
            val["current_seating_session_id"].as_str(),
            req.assigned_waiter_id,
        );
    }
    ok(val)
}

async fn assign_order_waiter(
    State(s): State<StaffState>,
    h: HeaderMap,
    Path(id): Path<String>,
    Json(req): Json<AssignWaiterRequest>,
) -> Response {
    let (_, _, role, rid) = identity(&s, &h).await?;
    require_manager_role(&role)?;
    let waiter_str = req.assigned_waiter_id.map(|v| v.to_string());
    let mut tx = s.pool.begin_with("BEGIN IMMEDIATE").await?;
    if sqlx::query(
        "UPDATE orders SET assigned_waiter_id=?1, server_staff_id=?1, updated_at=datetime('now') WHERE id=?2 AND restaurant_id=?3 AND (?1 IS NULL OR EXISTS(SELECT 1 FROM users WHERE id=?1 AND restaurant_id=?3 AND is_active=1))",
    )
    .bind(&waiter_str)
    .bind(&id)
    .bind(&rid)
    .execute(&mut *tx)
    .await?
    .rows_affected()
        == 0
    {
        return Err(bad("Unknown order or staff member"));
    }
    let o = snapshot(&mut tx, &rid, &id).await?;
    let mut table_broadcast: Option<(Uuid, String, Option<String>)> = None;
    if let Some(tid_str) = o["table_id"].as_str() {
        if let Some((tbl_num, sess_id)) = sqlx::query_as::<_, (String, Option<String>)>(
            "UPDATE tables SET assigned_waiter_id=?1, updated_at=datetime('now') WHERE id=?2 AND restaurant_id=?3 RETURNING table_number, current_seating_session_id",
        )
        .bind(&waiter_str)
        .bind(tid_str)
        .bind(&rid)
        .fetch_optional(&mut *tx)
        .await?
        {
            if let Ok(tid) = Uuid::parse_str(tid_str) {
                table_broadcast = Some((tid, tbl_num, sess_id));
            }
        }
    }
    tx.commit().await?;
    crate::ws::broadcast_new_order(&o);
    if let Some((tid, tbl_num, sess_id)) = table_broadcast {
        crate::ws::broadcast_table_waiter_assigned(
            tid,
            &tbl_num,
            sess_id.as_deref(),
            req.assigned_waiter_id,
        );
    }
    ok(o)
}

async fn claim_table(
    State(s): State<StaffState>,
    h: HeaderMap,
    Path(id): Path<String>,
) -> Response {
    let (staff_id, _, role, rid) = identity(&s, &h).await?;
    require_floor_role(&role)?;
    let mut tx = s.pool.begin_with("BEGIN IMMEDIATE").await?;
    let existing: Option<(String, Option<String>, Option<String>, String)> = sqlx::query_as(
        "SELECT status, current_seating_session_id, assigned_waiter_id, table_number FROM tables WHERE id=?1 AND restaurant_id=?2",
    )
    .bind(&id)
    .bind(&rid)
    .fetch_optional(&mut *tx)
    .await?;
    let (status, session_id, current_waiter, table_number) =
        existing.ok_or_else(|| AppError::NotFound("Table not found".into()))?;
    if !status.eq_ignore_ascii_case("OCCUPIED") || session_id.as_deref().unwrap_or("").is_empty() {
        return Err(bad("Table has no active seating session to claim"));
    }
    let has_active_order: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM orders WHERE restaurant_id=?1 AND table_id=?2 AND UPPER(status) NOT IN ('COMPLETED','CANCELLED') AND UPPER(COALESCE(payment_status,'UNPAID')) NOT IN ('PAID','REFUNDED'))",
    )
    .bind(&rid)
    .bind(&id)
    .fetch_one(&mut *tx)
    .await?;
    if !has_active_order {
        return Err(bad("Table has no active unpaid orders to claim"));
    }
    if let Some(ref held_by) = current_waiter {
        if held_by != &staff_id {
            return Err(AppError::Conflict(
                "Table is already claimed by another waiter".into(),
            ));
        }
    }
    let row = sqlx::query(
        "UPDATE tables SET assigned_waiter_id=?1, updated_at=datetime('now') WHERE id=?2 AND restaurant_id=?3 RETURNING *",
    )
    .bind(&staff_id)
    .bind(&id)
    .bind(&rid)
    .fetch_one(&mut *tx)
    .await?;
    sqlx::query(
        "UPDATE orders SET assigned_waiter_id=?1, server_staff_id=?1, updated_at=datetime('now') WHERE restaurant_id=?2 AND table_id=?3 AND UPPER(status) NOT IN ('COMPLETED','CANCELLED') AND UPPER(COALESCE(payment_status,'UNPAID')) NOT IN ('PAID','REFUNDED')",
    )
    .bind(&staff_id)
    .bind(&rid)
    .bind(&id)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    let val = record(row)?;
    if let (Ok(tid), Ok(wid)) = (Uuid::parse_str(&id), Uuid::parse_str(&staff_id)) {
        crate::ws::broadcast_table_waiter_assigned(
            tid,
            &table_number,
            session_id.as_deref(),
            Some(wid),
        );
    }
    ok(val)
}

async fn release_table(
    State(s): State<StaffState>,
    h: HeaderMap,
    Path(id): Path<String>,
) -> Response {
    let (staff_id, _, role, rid) = identity(&s, &h).await?;
    require_floor_role(&role)?;
    let mut tx = s.pool.begin_with("BEGIN IMMEDIATE").await?;
    let existing: Option<(Option<String>, Option<String>, String)> = sqlx::query_as(
        "SELECT current_seating_session_id, assigned_waiter_id, table_number FROM tables WHERE id=?1 AND restaurant_id=?2",
    )
    .bind(&id)
    .bind(&rid)
    .fetch_optional(&mut *tx)
    .await?;
    let (session_id, current_waiter, table_number) =
        existing.ok_or_else(|| AppError::NotFound("Table not found".into()))?;
    if current_waiter.is_none() {
        let row = sqlx::query("SELECT * FROM tables WHERE id=?1 AND restaurant_id=?2")
            .bind(&id)
            .bind(&rid)
            .fetch_one(&mut *tx)
            .await?;
        tx.commit().await?;
        return ok(record(row)?);
    }
    if let Some(ref held_by) = current_waiter {
        if held_by != &staff_id
            && !matches!(
                role.to_uppercase().as_str(),
                "ADMIN" | "MANAGER" | "CAPTAIN"
            )
        {
            return Err(AppError::Forbidden(
                "Only the assigned waiter or a manager can release this table".into(),
            ));
        }
    }
    let row = sqlx::query(
        "UPDATE tables SET assigned_waiter_id=NULL, updated_at=datetime('now') WHERE id=?1 AND restaurant_id=?2 RETURNING *",
    )
    .bind(&id)
    .bind(&rid)
    .fetch_one(&mut *tx)
    .await?;
    sqlx::query(
        "UPDATE orders SET assigned_waiter_id=NULL, server_staff_id=NULL, updated_at=datetime('now') WHERE restaurant_id=?1 AND table_id=?2 AND UPPER(status) NOT IN ('COMPLETED','CANCELLED') AND UPPER(COALESCE(payment_status,'UNPAID')) NOT IN ('PAID','REFUNDED')",
    )
    .bind(&rid)
    .bind(&id)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    let val = record(row)?;
    if let Ok(tid) = Uuid::parse_str(&id) {
        crate::ws::broadcast_table_waiter_assigned(tid, &table_number, session_id.as_deref(), None);
    }
    ok(val)
}

pub(crate) async fn resolve_table_waiter_sqlite(
    db: &mut SqliteConnection,
    rid: &str,
    table_id: &str,
    session_id: Option<&str>,
    table_waiter_id: Option<&str>,
    table_staff_id: Option<&str>,
    section: &str,
) -> Result<Option<String>, sqlx::Error> {
    if let Some(sid) = session_id.filter(|s| !s.is_empty()) {
        let session_waiter: Option<String> = sqlx::query_scalar(
            "SELECT assigned_waiter_id FROM orders WHERE restaurant_id=?1 AND table_id=?2 AND seating_session_id=?3 AND status!='CANCELLED' AND assigned_waiter_id IS NOT NULL ORDER BY updated_at DESC LIMIT 1",
        )
        .bind(rid)
        .bind(table_id)
        .bind(sid)
        .fetch_optional(&mut *db)
        .await?;
        if session_waiter.is_some() {
            return Ok(session_waiter);
        }
    }
    if let Some(w) = table_waiter_id.or(table_staff_id) {
        if !w.is_empty() {
            return Ok(Some(w.to_string()));
        }
    }
    if let Some(sid) = session_id.filter(|s| !s.is_empty()) {
        let session_server: Option<String> = sqlx::query_scalar(
            "SELECT server_staff_id FROM orders WHERE restaurant_id=?1 AND table_id=?2 AND seating_session_id=?3 AND status!='CANCELLED' AND server_staff_id IS NOT NULL ORDER BY updated_at DESC LIMIT 1",
        )
        .bind(rid)
        .bind(table_id)
        .bind(sid)
        .fetch_optional(&mut *db)
        .await?;
        if session_server.is_some() {
            return Ok(session_server);
        }
    }
    let section_waiter: Option<String> = sqlx::query_scalar(
        "SELECT id FROM users WHERE restaurant_id=?1 AND is_active=1 AND is_on_duty=1 AND UPPER(role) IN ('WAITER','CAPTAIN','STAFF') AND LOWER(COALESCE(assigned_section,''))=LOWER(?2) AND NOT EXISTS (SELECT 1 FROM staff_attendance sa WHERE sa.restaurant_id=users.restaurant_id AND sa.staff_id=users.id AND sa.attendance_date=date('now','+330 minutes') AND UPPER(sa.status) IN ('ABSENT','PAID_LEAVE')) ORDER BY created_at ASC LIMIT 1",
    )
    .bind(rid)
    .bind(section)
    .fetch_optional(&mut *db)
    .await?;
    Ok(section_waiter)
}

async fn fetch_staff_push_tokens_sqlite(
    pool: &SqlitePool,
    rid: &str,
    staff_id: &str,
) -> Vec<String> {
    sqlx::query_scalar::<_, String>(
        "SELECT spt.push_token FROM staff_push_tokens spt JOIN users u ON u.id=spt.staff_id AND u.restaurant_id=spt.restaurant_id WHERE spt.restaurant_id=?1 AND spt.staff_id=?2 AND u.is_active=1 AND u.is_on_duty=1 AND NOT EXISTS (SELECT 1 FROM staff_attendance sa WHERE sa.restaurant_id=u.restaurant_id AND sa.staff_id=u.id AND sa.attendance_date=date('now','+330 minutes') AND UPPER(sa.status) IN ('ABSENT','PAID_LEAVE'))",
    )
    .bind(rid)
    .bind(staff_id)
    .fetch_all(pool)
    .await
    .unwrap_or_default()
}

async fn public_service_request(
    State(s): State<StaffState>,
    Path(table_key): Path<String>,
    Json(req): Json<CreateServiceRequestPayload>,
) -> Response {
    let request_type = normalize_customer_request_type(&req.request_type)?;
    let note = req.note.as_deref().map(str::trim).filter(|v| !v.is_empty());

    let mut tx = s.pool.begin_with("BEGIN IMMEDIATE").await?;
    type SqliteTableLookupRow = (
        String,
        String,
        String,
        String,
        Option<String>,
        Option<String>,
        Option<String>,
    );
    let table_row: Option<SqliteTableLookupRow> =
        sqlx::query_as(
            "SELECT id, restaurant_id, table_number, section, current_seating_session_id, assigned_waiter_id, assigned_staff_id FROM tables WHERE id=?1 OR qr_token=?1 OR qr_code_identifier=?1 LIMIT 1",
        )
        .bind(&table_key)
        .fetch_optional(&mut *tx)
        .await?;
    let (table_id, rid, table_number, section, session_id, table_waiter, table_staff) =
        table_row.ok_or_else(|| AppError::NotFound("Table not found".into()))?;

    let idem_key = req
        .idempotency_key
        .as_deref()
        .map(str::trim)
        .filter(|v| !v.is_empty());
    if let Some(key) = idem_key {
        if let Some(existing) = sqlx::query(
            "SELECT * FROM service_requests WHERE restaurant_id=?1 AND idempotency_key=?2 LIMIT 1",
        )
        .bind(&rid)
        .bind(key)
        .fetch_optional(&mut *tx)
        .await?
        {
            tx.commit().await?;
            let mut val = record(existing)?;
            if let Some(obj) = val.as_object_mut() {
                obj.insert("table_number".into(), json!(table_number));
            }
            return ok(val);
        }
    }

    let recent_count: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM service_requests WHERE table_id=?1 AND request_type != 'ORDER_READY' AND created_at > datetime('now', '-30 seconds')",
    )
    .bind(&table_id)
    .fetch_one(&mut *tx)
    .await?;
    if recent_count > 0 {
        return Err(AppError::TooManyRequests(
            "Please wait 30 seconds before sending another service request.".into(),
        ));
    }

    let waiter_id = resolve_table_waiter_sqlite(
        &mut tx,
        &rid,
        &table_id,
        session_id.as_deref(),
        table_waiter.as_deref(),
        table_staff.as_deref(),
        &section,
    )
    .await?;

    let id = Uuid::new_v4().to_string();
    let row = sqlx::query(
        "INSERT INTO service_requests(id, restaurant_id, table_id, seating_session_id, assigned_waiter_id, request_type, note, status, idempotency_key) VALUES(?1,?2,?3,?4,?5,?6,?7,'PENDING',?8) RETURNING *",
    )
    .bind(&id)
    .bind(&rid)
    .bind(&table_id)
    .bind(&session_id)
    .bind(&waiter_id)
    .bind(request_type)
    .bind(note)
    .bind(idem_key)
    .fetch_one(&mut *tx)
    .await?;
    tx.commit().await?;

    let mut val = record(row)?;
    if let Some(obj) = val.as_object_mut() {
        obj.insert("table_number".into(), json!(table_number));
    }
    crate::ws::broadcast_service_request_created(&val);

    if let Some(ref wid) = waiter_id {
        let tokens = fetch_staff_push_tokens_sqlite(&s.pool, &rid, wid).await;
        if !tokens.is_empty() {
            let (title, body) =
                service_request_notification_copy(request_type, &table_number, note);
            dispatch_expo_push(
                tokens,
                title,
                body,
                json!({
                    "service_request_id": id,
                    "table_id": table_id,
                    "table_number": table_number,
                    "request_type": request_type,
                }),
            );
        }
    }

    ok(val)
}

async fn list_service_requests(
    State(s): State<StaffState>,
    h: HeaderMap,
    Query(q): Query<ListServiceRequestsQuery>,
) -> Response {
    let (staff_id, _, role, rid) = identity(&s, &h).await?;
    let role_up = role.to_uppercase();
    let is_supervisor = matches!(role_up.as_str(), "ADMIN" | "MANAGER" | "CAPTAIN");
    let mine_only = q.mine.unwrap_or(false) || !is_supervisor;
    let status_filter = q.status.as_deref().map(|s| s.trim().to_uppercase());

    let mut sql = String::from(
        "SELECT sr.*, t.table_number AS table_number FROM service_requests sr JOIN tables t ON t.id=sr.table_id WHERE sr.restaurant_id=?1",
    );
    if mine_only {
        if is_supervisor {
            sql.push_str(" AND sr.assigned_waiter_id=?2");
        } else {
            sql.push_str(" AND (sr.assigned_waiter_id=?2 OR sr.assigned_waiter_id IS NULL)");
        }
    }
    if let Some(ref st) = status_filter {
        if st == "ACTIVE" {
            sql.push_str(" AND sr.status IN ('PENDING','ACKNOWLEDGED')");
        } else if matches!(st.as_str(), "PENDING" | "ACKNOWLEDGED" | "DONE") {
            sql.push_str(&format!(" AND sr.status='{}'", st));
        }
    }
    sql.push_str(" ORDER BY sr.created_at DESC LIMIT 100");

    let rows = if mine_only {
        sqlx::query(&sql)
            .bind(&rid)
            .bind(&staff_id)
            .fetch_all(&s.pool)
            .await?
    } else {
        sqlx::query(&sql).bind(&rid).fetch_all(&s.pool).await?
    };
    let items: Result<Vec<Value>, AppError> = rows.into_iter().map(record).collect();
    ok(json!(items?))
}

async fn ack_service_request(
    State(s): State<StaffState>,
    h: HeaderMap,
    Path(id): Path<String>,
) -> Response {
    let (staff_id, _, role, rid) = identity(&s, &h).await?;
    require_floor_role(&role)?;
    let row = sqlx::query(
        "UPDATE service_requests SET status='ACKNOWLEDGED', acknowledged_by=?1, updated_at=datetime('now') WHERE id=?2 AND restaurant_id=?3 AND status='PENDING' RETURNING *",
    )
    .bind(&staff_id)
    .bind(&id)
    .bind(&rid)
    .fetch_optional(&s.pool)
    .await?;
    if let Some(row) = row {
        let val = record(row)?;
        crate::ws::broadcast_service_request_updated(&val);
        return ok(val);
    }
    let existing = sqlx::query("SELECT * FROM service_requests WHERE id=?1 AND restaurant_id=?2")
        .bind(&id)
        .bind(&rid)
        .fetch_optional(&s.pool)
        .await?
        .ok_or_else(|| bad("Service request not found"))?;
    let val = record(existing)?;
    if val["status"] == "ACKNOWLEDGED" && val["acknowledged_by"].as_str() == Some(staff_id.as_str())
    {
        return ok(val);
    }
    Err(bad("Service request already acknowledged or done"))
}

async fn done_service_request(
    State(s): State<StaffState>,
    h: HeaderMap,
    Path(id): Path<String>,
) -> Response {
    let (staff_id, _, role, rid) = identity(&s, &h).await?;
    require_floor_role(&role)?;
    let mut tx = s.pool.begin_with("BEGIN IMMEDIATE").await?;
    let row = sqlx::query(
        "UPDATE service_requests SET status='DONE', acknowledged_by=COALESCE(acknowledged_by, ?1), updated_at=datetime('now') WHERE id=?2 AND restaurant_id=?3 AND status!='DONE' RETURNING *",
    )
    .bind(&staff_id)
    .bind(&id)
    .bind(&rid)
    .fetch_optional(&mut *tx)
    .await?;
    let Some(row) = row else {
        let existing =
            sqlx::query("SELECT * FROM service_requests WHERE id=?1 AND restaurant_id=?2")
                .bind(&id)
                .bind(&rid)
                .fetch_optional(&mut *tx)
                .await?
                .ok_or_else(|| bad("Service request not found"))?;
        tx.commit().await?;
        return ok(record(existing)?);
    };
    let val = record(row)?;
    let mut served_order_ids: Vec<String> = Vec::new();
    let table_id_str = val["table_id"].as_str().unwrap_or("");
    if val["request_type"] == "ORDER_READY" {
        let order_number = val["note"]
            .as_str()
            .and_then(|n| n.strip_prefix("Order "))
            .and_then(|rest| rest.split_whitespace().next())
            .filter(|num| !num.is_empty());
        served_order_ids = if let Some(ord_num) = order_number {
            sqlx::query_scalar(
                "UPDATE orders SET status='SERVED', updated_at=datetime('now') WHERE restaurant_id=?1 AND order_number=?2 AND UPPER(status)='READY' RETURNING id",
            )
            .bind(&rid)
            .bind(ord_num)
            .fetch_all(&mut *tx)
            .await?
        } else {
            sqlx::query_scalar(
                "UPDATE orders SET status='SERVED', updated_at=datetime('now') WHERE restaurant_id=?1 AND table_id=?2 AND (?3 IS NULL OR seating_session_id IS ?3) AND UPPER(status)='READY' RETURNING id",
            )
            .bind(&rid)
            .bind(table_id_str)
            .bind(val["seating_session_id"].as_str())
            .fetch_all(&mut *tx)
            .await?
        };
    }
    tx.commit().await?;
    crate::ws::broadcast_service_request_updated(&val);
    let parsed_tid = Uuid::parse_str(table_id_str).ok();
    for oid in served_order_ids {
        if let Ok(uid) = Uuid::parse_str(&oid) {
            crate::ws::broadcast_order_status(uid, parsed_tid, None, "SERVED", None);
        }
    }
    ok(val)
}

async fn set_duty_status(
    State(s): State<StaffState>,
    h: HeaderMap,
    Json(req): Json<SetDutyStatusRequest>,
) -> Response {
    let (staff_id, _, _, rid) = identity(&s, &h).await?;
    if !req.is_on_duty {
        let claimed_tables: i64 = sqlx::query_scalar(
            "SELECT COUNT(*) FROM tables WHERE restaurant_id=?1 AND assigned_waiter_id=?2",
        )
        .bind(&rid)
        .bind(&staff_id)
        .fetch_one(&s.pool)
        .await?;
        let active_orders: i64 = sqlx::query_scalar(
            "SELECT COUNT(*) FROM orders WHERE restaurant_id=?1 AND assigned_waiter_id=?2 AND UPPER(status) NOT IN ('COMPLETED','CANCELLED') AND UPPER(COALESCE(payment_status,'UNPAID')) NOT IN ('PAID','REFUNDED')",
        )
        .bind(&rid)
        .bind(&staff_id)
        .fetch_one(&s.pool)
        .await?;
        if claimed_tables > 0 || active_orders > 0 {
            return Err(AppError::Conflict(format!(
                "Release or complete your {claimed_tables} claimed table(s) and {active_orders} active order(s) before going off duty"
            )));
        }
    }
    let is_on = i64::from(req.is_on_duty);
    sqlx::query("UPDATE users SET is_on_duty=?1 WHERE id=?2 AND restaurant_id=?3 AND is_active=1")
        .bind(is_on)
        .bind(&staff_id)
        .bind(&rid)
        .execute(&s.pool)
        .await?;
    crate::ws::broadcast_staff_duty_changed(&staff_id, req.is_on_duty);
    ok(json!({ "staff_id": staff_id, "is_on_duty": req.is_on_duty }))
}

async fn delete_push_token(State(s): State<StaffState>, h: HeaderMap, body: Bytes) -> Response {
    let (staff_id, _, _, rid) = identity(&s, &h).await?;
    let parsed = serde_json::from_slice::<DeletePushTokenRequest>(&body).ok();
    let token = parsed
        .as_ref()
        .and_then(|p| p.push_token.as_deref())
        .map(str::trim)
        .filter(|t| !t.is_empty());
    let res = if let Some(tok) = token {
        sqlx::query(
            "DELETE FROM staff_push_tokens WHERE restaurant_id=?1 AND staff_id=?2 AND push_token=?3",
        )
        .bind(&rid)
        .bind(&staff_id)
        .bind(tok)
        .execute(&s.pool)
        .await?
    } else {
        sqlx::query("DELETE FROM staff_push_tokens WHERE restaurant_id=?1 AND staff_id=?2")
            .bind(&rid)
            .bind(&staff_id)
            .execute(&s.pool)
            .await?
    };
    ok(json!({ "deleted": res.rows_affected() }))
}

async fn register_push_token(
    State(s): State<StaffState>,
    h: HeaderMap,
    Json(req): Json<RegisterPushTokenRequest>,
) -> Response {
    let (staff_id, _, _, rid) = identity(&s, &h).await?;
    let token = req.push_token.trim();
    if token.is_empty() {
        return Err(bad("push_token is required"));
    }
    let platform = if req.platform.trim().is_empty() {
        "expo"
    } else {
        req.platform.trim()
    };
    let id = Uuid::new_v4().to_string();
    let row = sqlx::query(
        "INSERT INTO staff_push_tokens(id, restaurant_id, staff_id, push_token, platform, updated_at) VALUES(?1,?2,?3,?4,?5,datetime('now')) ON CONFLICT(restaurant_id, staff_id, push_token) DO UPDATE SET platform=excluded.platform, updated_at=datetime('now') RETURNING *",
    )
    .bind(&id)
    .bind(&rid)
    .bind(&staff_id)
    .bind(token)
    .bind(platform)
    .fetch_one(&s.pool)
    .await?;
    ok(record(row)?)
}

pub(crate) async fn create_order_ready_alert_sqlite(
    pool: &SqlitePool,
    rid: &str,
    order_id: &str,
    order: &Value,
) {
    let Some(table_id) = order["table_id"].as_str() else {
        return;
    };
    let mut tx = match pool.begin_with("BEGIN IMMEDIATE").await {
        Ok(tx) => tx,
        Err(_) => return,
    };
    type SqliteReadyTableRow = (
        String,
        String,
        Option<String>,
        Option<String>,
        Option<String>,
    );
    let table_info: Option<SqliteReadyTableRow> =
        sqlx::query_as(
            "SELECT table_number, section, current_seating_session_id, assigned_waiter_id, assigned_staff_id FROM tables WHERE id=?1 AND restaurant_id=?2",
        )
        .bind(table_id)
        .bind(rid)
        .fetch_optional(&mut *tx)
        .await
        .ok()
        .flatten();
    let Some((table_number, section, table_session, table_waiter, table_staff)) = table_info else {
        return;
    };
    let session_id = order["seating_session_id"]
        .as_str()
        .map(str::to_string)
        .or(table_session);
    let server_floor_waiter = match order["server_staff_id"]
        .as_str()
        .map(str::trim)
        .filter(|w| !w.is_empty())
    {
        Some(sid) => sqlx::query_scalar::<_, String>(
            "SELECT id FROM users WHERE id=?1 AND restaurant_id=?2 AND is_active=1 AND UPPER(role) IN ('WAITER','CAPTAIN','STAFF')",
        )
        .bind(sid)
        .bind(rid)
        .fetch_optional(&mut *tx)
        .await
        .ok()
        .flatten(),
        None => None,
    };
    let waiter_id = order["assigned_waiter_id"]
        .as_str()
        .map(str::to_string)
        .filter(|w| !w.is_empty())
        .or(server_floor_waiter)
        .or_else(|| table_waiter.clone().filter(|w| !w.is_empty()));
    let waiter_id = match waiter_id {
        Some(w) => Some(w),
        None => resolve_table_waiter_sqlite(
            &mut tx,
            rid,
            table_id,
            session_id.as_deref(),
            table_waiter.as_deref(),
            table_staff.as_deref(),
            &section,
        )
        .await
        .ok()
        .flatten(),
    };
    let Some(wid) = waiter_id else {
        return;
    };
    let id = Uuid::new_v4().to_string();
    let note = format!(
        "Order {} is ready for pickup",
        order["order_number"].as_str().unwrap_or(order_id)
    );
    let Ok(row) = sqlx::query(
        "INSERT INTO service_requests(id, restaurant_id, table_id, seating_session_id, assigned_waiter_id, request_type, note, status) VALUES(?1,?2,?3,?4,?5,'ORDER_READY',?6,'PENDING') RETURNING *",
    )
    .bind(&id)
    .bind(rid)
    .bind(table_id)
    .bind(&session_id)
    .bind(&wid)
    .bind(&note)
    .fetch_one(&mut *tx)
    .await
    else {
        return;
    };
    if tx.commit().await.is_err() {
        return;
    }
    if let Ok(mut val) = record(row) {
        if let Some(obj) = val.as_object_mut() {
            obj.insert("table_number".into(), json!(table_number));
        }
        crate::ws::broadcast_service_request_created(&val);
    }
    let tokens = fetch_staff_push_tokens_sqlite(pool, rid, &wid).await;
    if !tokens.is_empty() {
        let (title, body) =
            service_request_notification_copy("ORDER_READY", &table_number, Some(&note));
        dispatch_expo_push(
            tokens,
            title,
            body,
            json!({
                "service_request_id": id,
                "order_id": order_id,
                "table_id": table_id,
                "table_number": table_number,
                "request_type": "ORDER_READY",
            }),
        );
    }
}

pub async fn complete_order_ready_alerts_sqlite(pool: &SqlitePool, rid: &str, order: &Value) {
    let Some(table_id) = order["table_id"].as_str() else {
        return;
    };
    let session_id = order["seating_session_id"].as_str();
    let Ok(rows) = sqlx::query(
        "UPDATE service_requests SET status='DONE', updated_at=datetime('now')
         WHERE restaurant_id=?1 AND table_id=?2 AND request_type='ORDER_READY'
         AND status IN ('PENDING','ACKNOWLEDGED')
         AND (?3 IS NULL OR seating_session_id IS NULL OR seating_session_id=?3)
         RETURNING *",
    )
    .bind(rid)
    .bind(table_id)
    .bind(session_id)
    .fetch_all(pool)
    .await
    else {
        return;
    };
    for row in rows {
        if let Ok(val) = record(row) {
            crate::ws::broadcast_service_request_updated(&val);
        }
    }
}
