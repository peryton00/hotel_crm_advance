use axum::{
    body::Bytes,
    extract::{Path, Query, State},
    response::IntoResponse,
    Json,
};
use serde_json::json;
use sqlx::PgPool;
use uuid::Uuid;

use crate::{
    auth::TenantContext,
    error::AppError,
    models::{
        common::ApiResponse,
        order::Order,
        table::{
            AssignTableStaffRequest, CreateTableRequest, RestaurantTable, TransferTableRequest,
            UpdateTableStatusRequest,
        },
    },
    push::{
        dispatch_expo_push, normalize_customer_request_type, service_request_notification_copy,
        AssignWaiterRequest, CreateServiceRequestPayload, DeletePushTokenRequest,
        ListServiceRequestsQuery, RegisterPushTokenRequest, ServiceRequestRow,
        SetDutyStatusRequest,
    },
    repositories::TableRepository,
};

pub async fn list_tables(
    State(pool): State<PgPool>,
    tenant: TenantContext,
) -> Result<impl IntoResponse, AppError> {
    let tables = TableRepository::list_by_restaurant(&pool, tenant.restaurant_id).await?;
    Ok(Json(ApiResponse::success(tables)))
}

pub async fn create_table(
    State(pool): State<PgPool>,
    tenant: TenantContext,
    Json(req): Json<CreateTableRequest>,
) -> Result<impl IntoResponse, AppError> {
    let table = TableRepository::create_table(&pool, tenant.restaurant_id, req).await?;
    Ok(Json(ApiResponse::success(table)))
}

pub async fn delete_table(
    State(pool): State<PgPool>,
    tenant: TenantContext,
    Path(table_id): Path<Uuid>,
) -> Result<impl IntoResponse, AppError> {
    TableRepository::delete_table(&pool, tenant.restaurant_id, table_id).await?;
    Ok(Json(ApiResponse::with_message(
        serde_json::json!({ "deleted": true }),
        "Table deleted successfully",
    )))
}

pub async fn update_table_status(
    State(pool): State<PgPool>,
    tenant: TenantContext,
    Path(table_id): Path<Uuid>,
    Json(req): Json<UpdateTableStatusRequest>,
) -> Result<impl IntoResponse, AppError> {
    let table = TableRepository::update_status(
        &pool,
        tenant.restaurant_id,
        table_id,
        req.status.as_deref(),
        req.active_order_id,
        req.assigned_staff_id.map(Some),
        req.ordering_enabled,
    )
    .await?;

    Ok(Json(ApiResponse::success(table)))
}

pub async fn assign_table_staff(
    State(pool): State<PgPool>,
    tenant: TenantContext,
    Path(table_id): Path<Uuid>,
    Json(req): Json<AssignTableStaffRequest>,
) -> Result<impl IntoResponse, AppError> {
    let table =
        TableRepository::assign_staff(&pool, tenant.restaurant_id, table_id, req.assigned_staff_id)
            .await?;

    Ok(Json(ApiResponse::success(table)))
}

pub async fn transfer_table(
    State(pool): State<PgPool>,
    tenant: TenantContext,
    Json(req): Json<TransferTableRequest>,
) -> Result<impl IntoResponse, AppError> {
    TableRepository::transfer_table(
        &pool,
        tenant.restaurant_id,
        req.from_table_id,
        req.to_table_id,
        req.reason,
        Some(tenant.user.user_id),
    )
    .await?;

    Ok(Json(ApiResponse::with_message(
        serde_json::json!({ "transferred": true }),
        "Table transfer completed successfully",
    )))
}

async fn resolve_pg_staff_id(
    pool: &PgPool,
    restaurant_id: Uuid,
    staff_or_auth_id: Uuid,
) -> Result<Option<Uuid>, AppError> {
    let row = sqlx::query_scalar::<_, Uuid>(
        "SELECT id FROM staff_members WHERE restaurant_id = $1 AND is_active = true AND (id = $2 OR auth_user_id = $2) LIMIT 1",
    )
    .bind(restaurant_id)
    .bind(staff_or_auth_id)
    .fetch_optional(pool)
    .await?;
    Ok(row)
}

async fn resolve_table_waiter_pg(
    pool: &PgPool,
    restaurant_id: Uuid,
    table_id: Uuid,
    session_id: Option<&str>,
    table_waiter_id: Option<Uuid>,
    table_staff_id: Option<Uuid>,
    section: &str,
) -> Result<Option<Uuid>, AppError> {
    if let Some(sid) = session_id.filter(|s| !s.is_empty()) {
        let session_waiter = sqlx::query_scalar::<_, Uuid>(
            "SELECT assigned_waiter_id FROM orders WHERE restaurant_id = $1 AND table_id = $2 AND seating_session_id = $3 AND LOWER(status) != 'cancelled' AND assigned_waiter_id IS NOT NULL ORDER BY updated_at DESC LIMIT 1",
        )
        .bind(restaurant_id)
        .bind(table_id)
        .bind(sid)
        .fetch_optional(pool)
        .await?;
        if session_waiter.is_some() {
            return Ok(session_waiter);
        }
    }
    if let Some(w) = table_waiter_id.or(table_staff_id) {
        return Ok(Some(w));
    }
    if let Some(sid) = session_id.filter(|s| !s.is_empty()) {
        let session_server = sqlx::query_scalar::<_, Uuid>(
            "SELECT server_staff_id FROM orders WHERE restaurant_id = $1 AND table_id = $2 AND seating_session_id = $3 AND LOWER(status) != 'cancelled' AND server_staff_id IS NOT NULL ORDER BY updated_at DESC LIMIT 1",
        )
        .bind(restaurant_id)
        .bind(table_id)
        .bind(sid)
        .fetch_optional(pool)
        .await?;
        if session_server.is_some() {
            return Ok(session_server);
        }
    }
    let section_waiter = sqlx::query_scalar::<_, Uuid>(
        r#"
        SELECT sm.id
        FROM staff_members sm
        WHERE sm.restaurant_id = $1
          AND sm.is_active = true
          AND sm.is_on_duty = true
          AND UPPER(sm.role) IN ('WAITER','CAPTAIN','STAFF')
          AND LOWER(COALESCE(sm.assigned_section,'')) = LOWER($2)
          AND NOT EXISTS (
              SELECT 1 FROM staff_attendance sa
              WHERE sa.restaurant_id = sm.restaurant_id
                AND sa.staff_id = sm.id
                AND sa.attendance_date = (NOW() AT TIME ZONE COALESCE((SELECT timezone FROM restaurants WHERE id = sm.restaurant_id), 'Asia/Kolkata'))::date
                AND UPPER(sa.status) IN ('ABSENT', 'PAID_LEAVE')
          )
        ORDER BY sm.created_at ASC
        LIMIT 1
        "#,
    )
    .bind(restaurant_id)
    .bind(section)
    .fetch_optional(pool)
    .await?;
    Ok(section_waiter)
}

async fn fetch_staff_push_tokens_pg(
    pool: &PgPool,
    restaurant_id: Uuid,
    staff_id: Uuid,
) -> Vec<String> {
    sqlx::query_scalar::<_, String>(
        r#"
        SELECT spt.push_token
        FROM staff_push_tokens spt
        JOIN staff_members sm ON sm.id = spt.staff_id AND sm.restaurant_id = spt.restaurant_id
        WHERE spt.restaurant_id = $1
          AND spt.staff_id = $2
          AND sm.is_active = true
          AND sm.is_on_duty = true
          AND NOT EXISTS (
              SELECT 1 FROM staff_attendance sa
              WHERE sa.restaurant_id = sm.restaurant_id
                AND sa.staff_id = sm.id
                AND sa.attendance_date = (NOW() AT TIME ZONE COALESCE((SELECT timezone FROM restaurants WHERE id = sm.restaurant_id), 'Asia/Kolkata'))::date
                AND UPPER(sa.status) IN ('ABSENT', 'PAID_LEAVE')
          )
        "#,
    )
    .bind(restaurant_id)
    .bind(staff_id)
    .fetch_all(pool)
    .await
    .unwrap_or_default()
}

pub async fn assign_table_waiter(
    State(pool): State<PgPool>,
    tenant: TenantContext,
    Path(table_id): Path<Uuid>,
    Json(req): Json<AssignWaiterRequest>,
) -> Result<impl IntoResponse, AppError> {
    if !matches!(
        tenant.staff_role.to_uppercase().as_str(),
        "ADMIN" | "MANAGER"
    ) {
        return Err(AppError::Forbidden("Admin or Manager role required".into()));
    }
    let valid_waiter_id = match req.assigned_waiter_id {
        Some(id) => Some(
            resolve_pg_staff_id(&pool, tenant.restaurant_id, id)
                .await?
                .ok_or_else(|| AppError::BadRequest("Unknown or inactive staff member".into()))?,
        ),
        None => None,
    };
    let table = sqlx::query_as::<_, RestaurantTable>(
        r#"
        UPDATE tables
        SET assigned_waiter_id = $3,
            updated_at = NOW()
        WHERE restaurant_id = $1 AND id = $2
        RETURNING id, restaurant_id,
                  COALESCE(table_number, number) AS table_number,
                  capacity, section,
                  status::text AS status,
                  COALESCE(qr_code_identifier, qr_token) AS qr_code_identifier,
                  active_order_id, assigned_staff_id, assigned_waiter_id,
                  ordering_enabled,
                  CASE
                      WHEN current_seating_session_id::text ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                      THEN current_seating_session_id::uuid
                      ELSE NULL
                  END AS current_seating_session_id,
                  created_at, updated_at
        "#,
    )
    .bind(tenant.restaurant_id)
    .bind(table_id)
    .bind(valid_waiter_id)
    .fetch_optional(&pool)
    .await?
    .ok_or_else(|| AppError::NotFound("Table not found".into()))?;

    sqlx::query(
        "UPDATE orders SET assigned_waiter_id = $3, server_staff_id = $3, updated_at = NOW() WHERE restaurant_id = $1 AND table_id = $2 AND UPPER(status::text) NOT IN ('COMPLETED','CANCELLED') AND UPPER(COALESCE(payment_status::text,'UNPAID')) NOT IN ('PAID','REFUNDED')",
    )
    .bind(tenant.restaurant_id)
    .bind(table_id)
    .bind(valid_waiter_id)
    .execute(&pool)
    .await?;

    crate::ws::broadcast_table_waiter_assigned(
        table.id,
        &table.table_number,
        table
            .current_seating_session_id
            .map(|u| u.to_string())
            .as_deref(),
        table.assigned_waiter_id,
    );
    Ok(Json(ApiResponse::success(table)))
}

pub async fn claim_table(
    State(pool): State<PgPool>,
    tenant: TenantContext,
    Path(table_id): Path<Uuid>,
) -> Result<impl IntoResponse, AppError> {
    let role_up = tenant.staff_role.to_uppercase();
    if !matches!(
        role_up.as_str(),
        "ADMIN" | "MANAGER" | "CAPTAIN" | "WAITER" | "STAFF"
    ) {
        return Err(AppError::Forbidden(
            "Waiter, Captain, or Manager role required".into(),
        ));
    }
    let staff_id = resolve_pg_staff_id(&pool, tenant.restaurant_id, tenant.user.user_id)
        .await?
        .unwrap_or(tenant.user.user_id);

    let existing: Option<(String, Option<String>, Option<Uuid>, String)> = sqlx::query_as(
        "SELECT status::text, current_seating_session_id, assigned_waiter_id, COALESCE(table_number, number) FROM tables WHERE restaurant_id = $1 AND id = $2",
    )
    .bind(tenant.restaurant_id)
    .bind(table_id)
    .fetch_optional(&pool)
    .await?;
    let (status, session_id, current_waiter, table_number) =
        existing.ok_or_else(|| AppError::NotFound("Table not found".into()))?;

    if !status.eq_ignore_ascii_case("OCCUPIED") || session_id.as_deref().unwrap_or("").is_empty() {
        return Err(AppError::BadRequest(
            "Table has no active seating session to claim".into(),
        ));
    }
    let has_active_order: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM orders WHERE restaurant_id = $1 AND table_id = $2 AND UPPER(status::text) NOT IN ('COMPLETED','CANCELLED') AND UPPER(COALESCE(payment_status::text,'UNPAID')) NOT IN ('PAID','REFUNDED'))",
    )
    .bind(tenant.restaurant_id)
    .bind(table_id)
    .fetch_one(&pool)
    .await?;
    if !has_active_order {
        return Err(AppError::BadRequest(
            "Table has no active unpaid orders to claim".into(),
        ));
    }
    if let Some(held_by) = current_waiter {
        if held_by != staff_id {
            return Err(AppError::Conflict(
                "Table is already claimed by another waiter".into(),
            ));
        }
    }

    let table = sqlx::query_as::<_, RestaurantTable>(
        r#"
        UPDATE tables
        SET assigned_waiter_id = $3, updated_at = NOW()
        WHERE restaurant_id = $1 AND id = $2
        RETURNING id, restaurant_id,
                  COALESCE(table_number, number) AS table_number,
                  capacity, section,
                  status::text AS status,
                  COALESCE(qr_code_identifier, qr_token) AS qr_code_identifier,
                  active_order_id, assigned_staff_id, assigned_waiter_id,
                  ordering_enabled,
                  CASE
                      WHEN current_seating_session_id::text ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                      THEN current_seating_session_id::uuid
                      ELSE NULL
                  END AS current_seating_session_id,
                  created_at, updated_at
        "#,
    )
    .bind(tenant.restaurant_id)
    .bind(table_id)
    .bind(staff_id)
    .fetch_one(&pool)
    .await?;

    if let Some(ref sid) = session_id {
        let _ = sqlx::query(
            "UPDATE orders SET assigned_waiter_id = COALESCE(assigned_waiter_id, $4) WHERE restaurant_id = $1 AND table_id = $2 AND seating_session_id = $3 AND LOWER(status) != 'cancelled'",
        )
        .bind(tenant.restaurant_id)
        .bind(table_id)
        .bind(sid)
        .bind(staff_id)
        .execute(&pool)
        .await;
    }

    sqlx::query(
        "UPDATE orders SET assigned_waiter_id = $3, server_staff_id = $3, updated_at = NOW() WHERE restaurant_id = $1 AND table_id = $2 AND UPPER(status::text) NOT IN ('COMPLETED','CANCELLED') AND UPPER(COALESCE(payment_status::text,'UNPAID')) NOT IN ('PAID','REFUNDED')",
    )
    .bind(tenant.restaurant_id)
    .bind(table_id)
    .bind(staff_id)
    .execute(&pool)
    .await?;

    crate::ws::broadcast_table_waiter_assigned(
        table.id,
        &table_number,
        session_id.as_deref(),
        Some(staff_id),
    );
    Ok(Json(ApiResponse::success(table)))
}

pub async fn release_table(
    State(pool): State<PgPool>,
    tenant: TenantContext,
    Path(table_id): Path<Uuid>,
) -> Result<impl IntoResponse, AppError> {
    let role_up = tenant.staff_role.to_uppercase();
    if !matches!(
        role_up.as_str(),
        "ADMIN" | "MANAGER" | "CAPTAIN" | "WAITER" | "STAFF"
    ) {
        return Err(AppError::Forbidden(
            "Waiter, Captain, or Manager role required".into(),
        ));
    }
    let staff_id = resolve_pg_staff_id(&pool, tenant.restaurant_id, tenant.user.user_id)
        .await?
        .unwrap_or(tenant.user.user_id);

    let existing: Option<(Option<String>, Option<Uuid>, String)> = sqlx::query_as(
        "SELECT current_seating_session_id, assigned_waiter_id, COALESCE(table_number, number) FROM tables WHERE restaurant_id = $1 AND id = $2",
    )
    .bind(tenant.restaurant_id)
    .bind(table_id)
    .fetch_optional(&pool)
    .await?;
    let (session_id, current_waiter, table_number) =
        existing.ok_or_else(|| AppError::NotFound("Table not found".into()))?;

    if current_waiter.is_none() {
        let table = sqlx::query_as::<_, RestaurantTable>(
            r#"
            SELECT id, restaurant_id,
                   COALESCE(table_number, number) AS table_number,
                   capacity, section,
                   status::text AS status,
                   COALESCE(qr_code_identifier, qr_token) AS qr_code_identifier,
                   active_order_id, assigned_staff_id, assigned_waiter_id,
                   ordering_enabled,
                   CASE
                       WHEN current_seating_session_id::text ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                       THEN current_seating_session_id::uuid
                       ELSE NULL
                   END AS current_seating_session_id,
                   created_at, updated_at
            FROM tables
            WHERE restaurant_id = $1 AND id = $2
            "#,
        )
        .bind(tenant.restaurant_id)
        .bind(table_id)
        .fetch_one(&pool)
        .await?;
        return Ok(Json(ApiResponse::success(table)));
    }

    if let Some(held_by) = current_waiter {
        if held_by != staff_id && !matches!(role_up.as_str(), "ADMIN" | "MANAGER" | "CAPTAIN") {
            return Err(AppError::Forbidden(
                "Only the assigned waiter or a manager can release this table".into(),
            ));
        }
    }

    let table = sqlx::query_as::<_, RestaurantTable>(
        r#"
        UPDATE tables
        SET assigned_waiter_id = NULL, updated_at = NOW()
        WHERE restaurant_id = $1 AND id = $2
        RETURNING id, restaurant_id,
                  COALESCE(table_number, number) AS table_number,
                  capacity, section,
                  status::text AS status,
                  COALESCE(qr_code_identifier, qr_token) AS qr_code_identifier,
                  active_order_id, assigned_staff_id, assigned_waiter_id,
                  ordering_enabled,
                  CASE
                      WHEN current_seating_session_id::text ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                      THEN current_seating_session_id::uuid
                      ELSE NULL
                  END AS current_seating_session_id,
                  created_at, updated_at
        "#,
    )
    .bind(tenant.restaurant_id)
    .bind(table_id)
    .fetch_one(&pool)
    .await?;

    sqlx::query(
        "UPDATE orders SET assigned_waiter_id = NULL, server_staff_id = NULL, updated_at = NOW() WHERE restaurant_id = $1 AND table_id = $2 AND UPPER(status::text) NOT IN ('COMPLETED','CANCELLED') AND UPPER(COALESCE(payment_status::text,'UNPAID')) NOT IN ('PAID','REFUNDED')",
    )
    .bind(tenant.restaurant_id)
    .bind(table_id)
    .execute(&pool)
    .await?;

    crate::ws::broadcast_table_waiter_assigned(
        table.id,
        &table_number,
        session_id.as_deref(),
        None,
    );
    Ok(Json(ApiResponse::success(table)))
}

pub async fn public_service_request(
    State(pool): State<PgPool>,
    Path(table_key): Path<String>,
    Json(req): Json<CreateServiceRequestPayload>,
) -> Result<impl IntoResponse, AppError> {
    let request_type = normalize_customer_request_type(&req.request_type)?;
    let note = req.note.as_deref().map(str::trim).filter(|v| !v.is_empty());

    type PgTableLookupRow = (
        Uuid,
        Uuid,
        String,
        String,
        Option<String>,
        Option<Uuid>,
        Option<Uuid>,
    );
    let table_row: Option<PgTableLookupRow> = sqlx::query_as(
        "SELECT id, restaurant_id, COALESCE(table_number, number), section, current_seating_session_id, assigned_waiter_id, assigned_staff_id FROM tables WHERE id::text = $1 OR qr_token = $1 OR qr_code_identifier = $1 LIMIT 1",
    )
    .bind(&table_key)
    .fetch_optional(&pool)
    .await?;

    let (table_id, restaurant_id, table_number, section, session_id, table_waiter, table_staff) =
        table_row.ok_or_else(|| AppError::NotFound("Table not found".into()))?;

    let idem_key = req
        .idempotency_key
        .as_deref()
        .map(str::trim)
        .filter(|v| !v.is_empty());
    if let Some(key) = idem_key {
        if let Some(existing) = sqlx::query_as::<_, ServiceRequestRow>(
            r#"
            SELECT sr.id, sr.restaurant_id, sr.table_id, sr.seating_session_id, sr.assigned_waiter_id,
                   sr.request_type, sr.note, sr.status, sr.acknowledged_by, sr.created_at, sr.updated_at,
                   COALESCE(t.table_number, t.number) AS table_number
            FROM service_requests sr
            JOIN tables t ON t.id = sr.table_id
            WHERE sr.restaurant_id = $1 AND sr.idempotency_key = $2
            LIMIT 1
            "#,
        )
        .bind(restaurant_id)
        .bind(key)
        .fetch_optional(&pool)
        .await?
        {
            return Ok(Json(ApiResponse::success(existing)));
        }
    }

    let recent_count: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM service_requests WHERE table_id = $1 AND request_type != 'ORDER_READY' AND created_at > NOW() - INTERVAL '30 seconds'",
    )
    .bind(table_id)
    .fetch_one(&pool)
    .await?;
    if recent_count > 0 {
        return Err(AppError::TooManyRequests(
            "Please wait 30 seconds before sending another service request.".into(),
        ));
    }

    let waiter_id = resolve_table_waiter_pg(
        &pool,
        restaurant_id,
        table_id,
        session_id.as_deref(),
        table_waiter,
        table_staff,
        &section,
    )
    .await?;

    let mut created = sqlx::query_as::<_, ServiceRequestRow>(
        r#"
        INSERT INTO service_requests (
            restaurant_id, table_id, seating_session_id, assigned_waiter_id, request_type, note, status, idempotency_key
        )
        VALUES ($1, $2, $3, $4, $5, $6, 'PENDING', $7)
        RETURNING id, restaurant_id, table_id, seating_session_id, assigned_waiter_id,
                  request_type, note, status, acknowledged_by, created_at, updated_at,
                  NULL::text AS table_number
        "#,
    )
    .bind(restaurant_id)
    .bind(table_id)
    .bind(&session_id)
    .bind(waiter_id)
    .bind(request_type)
    .bind(note)
    .bind(idem_key)
    .fetch_one(&pool)
    .await?;
    created.table_number = Some(table_number.clone());

    crate::ws::broadcast_service_request_created(&created);

    if let Some(wid) = waiter_id {
        let tokens = fetch_staff_push_tokens_pg(&pool, restaurant_id, wid).await;
        if !tokens.is_empty() {
            let (title, body) =
                service_request_notification_copy(request_type, &table_number, note);
            dispatch_expo_push(
                tokens,
                title,
                body,
                json!({
                    "service_request_id": created.id,
                    "table_id": table_id,
                    "table_number": table_number,
                    "request_type": request_type,
                }),
            );
        }
    }

    Ok(Json(ApiResponse::success(created)))
}

pub async fn list_service_requests(
    State(pool): State<PgPool>,
    tenant: TenantContext,
    Query(q): Query<ListServiceRequestsQuery>,
) -> Result<impl IntoResponse, AppError> {
    let staff_id = resolve_pg_staff_id(&pool, tenant.restaurant_id, tenant.user.user_id)
        .await?
        .unwrap_or(tenant.user.user_id);
    let role_up = tenant.staff_role.to_uppercase();
    let is_supervisor = matches!(role_up.as_str(), "ADMIN" | "MANAGER" | "CAPTAIN");
    let mine_only = q.mine.unwrap_or(false) || !is_supervisor;
    let status_filter = q.status.as_deref().map(|s| s.trim().to_uppercase());

    let items = sqlx::query_as::<_, ServiceRequestRow>(
        r#"
        SELECT sr.id, sr.restaurant_id, sr.table_id, sr.seating_session_id, sr.assigned_waiter_id,
               sr.request_type, sr.note, sr.status, sr.acknowledged_by, sr.created_at, sr.updated_at,
               COALESCE(t.table_number, t.number) AS table_number
        FROM service_requests sr
        JOIN tables t ON t.id = sr.table_id
        WHERE sr.restaurant_id = $1
          AND ($2 = false OR ($3 = true AND sr.assigned_waiter_id = $4) OR ($3 = false AND (sr.assigned_waiter_id = $4 OR sr.assigned_waiter_id IS NULL)))
          AND ($5::text IS NULL OR ($5 = 'ACTIVE' AND sr.status IN ('PENDING','ACKNOWLEDGED')) OR sr.status = $5)
        ORDER BY sr.created_at DESC
        LIMIT 100
        "#,
    )
    .bind(tenant.restaurant_id)
    .bind(mine_only)
    .bind(is_supervisor)
    .bind(staff_id)
    .bind(status_filter)
    .fetch_all(&pool)
    .await?;

    Ok(Json(ApiResponse::success(items)))
}

pub async fn ack_service_request(
    State(pool): State<PgPool>,
    tenant: TenantContext,
    Path(id): Path<Uuid>,
) -> Result<impl IntoResponse, AppError> {
    let staff_id = resolve_pg_staff_id(&pool, tenant.restaurant_id, tenant.user.user_id)
        .await?
        .unwrap_or(tenant.user.user_id);
    if let Some(updated) = sqlx::query_as::<_, ServiceRequestRow>(
        r#"
        UPDATE service_requests
        SET status = 'ACKNOWLEDGED', acknowledged_by = $3, updated_at = NOW()
        WHERE restaurant_id = $1 AND id = $2 AND status = 'PENDING'
        RETURNING id, restaurant_id, table_id, seating_session_id, assigned_waiter_id,
                  request_type, note, status, acknowledged_by, created_at, updated_at,
                  NULL::text AS table_number
        "#,
    )
    .bind(tenant.restaurant_id)
    .bind(id)
    .bind(staff_id)
    .fetch_optional(&pool)
    .await?
    {
        crate::ws::broadcast_service_request_updated(&updated);
        return Ok(Json(ApiResponse::success(updated)));
    }

    let existing = sqlx::query_as::<_, ServiceRequestRow>(
        r#"
        SELECT id, restaurant_id, table_id, seating_session_id, assigned_waiter_id,
               request_type, note, status, acknowledged_by, created_at, updated_at,
               NULL::text AS table_number
        FROM service_requests
        WHERE restaurant_id = $1 AND id = $2
        "#,
    )
    .bind(tenant.restaurant_id)
    .bind(id)
    .fetch_optional(&pool)
    .await?
    .ok_or_else(|| AppError::NotFound("Service request not found".into()))?;

    if existing.status == "ACKNOWLEDGED" && existing.acknowledged_by == Some(staff_id) {
        return Ok(Json(ApiResponse::success(existing)));
    }

    Err(AppError::BadRequest(
        "Service request already acknowledged or done".into(),
    ))
}

pub async fn done_service_request(
    State(pool): State<PgPool>,
    tenant: TenantContext,
    Path(id): Path<Uuid>,
) -> Result<impl IntoResponse, AppError> {
    let staff_id = resolve_pg_staff_id(&pool, tenant.restaurant_id, tenant.user.user_id)
        .await?
        .unwrap_or(tenant.user.user_id);
    let mut tx = pool.begin().await?;
    let updated = sqlx::query_as::<_, ServiceRequestRow>(
        r#"
        UPDATE service_requests
        SET status = 'DONE', acknowledged_by = COALESCE(acknowledged_by, $3), updated_at = NOW()
        WHERE restaurant_id = $1 AND id = $2 AND status != 'DONE'
        RETURNING id, restaurant_id, table_id, seating_session_id, assigned_waiter_id,
                  request_type, note, status, acknowledged_by, created_at, updated_at,
                  NULL::text AS table_number
        "#,
    )
    .bind(tenant.restaurant_id)
    .bind(id)
    .bind(staff_id)
    .fetch_optional(&mut *tx)
    .await?;

    let Some(updated) = updated else {
        let existing = sqlx::query_as::<_, ServiceRequestRow>(
            r#"
            SELECT id, restaurant_id, table_id, seating_session_id, assigned_waiter_id,
                   request_type, note, status, acknowledged_by, created_at, updated_at,
                   NULL::text AS table_number
            FROM service_requests
            WHERE restaurant_id = $1 AND id = $2
            "#,
        )
        .bind(tenant.restaurant_id)
        .bind(id)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(|| AppError::NotFound("Service request not found".into()))?;
        tx.commit().await?;
        return Ok(Json(ApiResponse::success(existing)));
    };

    let mut served_order_ids: Vec<Uuid> = Vec::new();
    if updated.request_type == "ORDER_READY" {
        let order_number = updated
            .note
            .as_deref()
            .and_then(|n| n.strip_prefix("Order "))
            .and_then(|rest| rest.split_whitespace().next())
            .filter(|num| !num.is_empty());
        served_order_ids = if let Some(ord_num) = order_number {
            sqlx::query_scalar::<_, Uuid>(
                "UPDATE orders SET status = 'served', updated_at = NOW() WHERE restaurant_id = $1 AND order_number = $2 AND LOWER(status) = 'ready' RETURNING id",
            )
            .bind(tenant.restaurant_id)
            .bind(ord_num)
            .fetch_all(&mut *tx)
            .await?
        } else {
            sqlx::query_scalar::<_, Uuid>(
                "UPDATE orders SET status = 'served', updated_at = NOW() WHERE restaurant_id = $1 AND table_id = $2 AND ($3::text IS NULL OR seating_session_id::text = $3) AND LOWER(status) = 'ready' RETURNING id",
            )
            .bind(tenant.restaurant_id)
            .bind(updated.table_id)
            .bind(updated.seating_session_id.as_deref())
            .fetch_all(&mut *tx)
            .await?
        };
    }

    tx.commit().await?;
    crate::ws::broadcast_service_request_updated(&updated);
    for oid in served_order_ids {
        crate::ws::broadcast_order_status(oid, Some(updated.table_id), None, "SERVED", None);
    }
    Ok(Json(ApiResponse::success(updated)))
}

pub async fn set_duty_status(
    State(pool): State<PgPool>,
    tenant: TenantContext,
    Json(req): Json<SetDutyStatusRequest>,
) -> Result<impl IntoResponse, AppError> {
    let staff_id = resolve_pg_staff_id(&pool, tenant.restaurant_id, tenant.user.user_id)
        .await?
        .unwrap_or(tenant.user.user_id);
    if !req.is_on_duty {
        let claimed_tables: i64 = sqlx::query_scalar(
            "SELECT COUNT(*) FROM tables WHERE restaurant_id = $1 AND assigned_waiter_id = $2",
        )
        .bind(tenant.restaurant_id)
        .bind(staff_id)
        .fetch_one(&pool)
        .await?;
        let active_orders: i64 = sqlx::query_scalar(
            "SELECT COUNT(*) FROM orders WHERE restaurant_id = $1 AND assigned_waiter_id = $2 AND UPPER(status::text) NOT IN ('COMPLETED','CANCELLED') AND UPPER(COALESCE(payment_status::text,'UNPAID')) NOT IN ('PAID','REFUNDED')",
        )
        .bind(tenant.restaurant_id)
        .bind(staff_id)
        .fetch_one(&pool)
        .await?;
        if claimed_tables > 0 || active_orders > 0 {
            return Err(AppError::Conflict(format!(
                "Release or complete your {claimed_tables} claimed table(s) and {active_orders} active order(s) before going off duty"
            )));
        }
    }
    sqlx::query(
        "UPDATE staff_members SET is_on_duty = $3, updated_at = NOW() WHERE restaurant_id = $1 AND id = $2",
    )
    .bind(tenant.restaurant_id)
    .bind(staff_id)
    .bind(req.is_on_duty)
    .execute(&pool)
    .await?;

    crate::ws::broadcast_staff_duty_changed(&staff_id.to_string(), req.is_on_duty);

    Ok(Json(ApiResponse::success(json!({
        "staff_id": staff_id,
        "is_on_duty": req.is_on_duty,
    }))))
}

pub async fn delete_push_token(
    State(pool): State<PgPool>,
    tenant: TenantContext,
    body: Bytes,
) -> Result<impl IntoResponse, AppError> {
    let staff_id = resolve_pg_staff_id(&pool, tenant.restaurant_id, tenant.user.user_id)
        .await?
        .unwrap_or(tenant.user.user_id);
    let parsed = serde_json::from_slice::<DeletePushTokenRequest>(&body).ok();
    let token = parsed
        .as_ref()
        .and_then(|p| p.push_token.as_deref())
        .map(str::trim)
        .filter(|t| !t.is_empty());
    let res = if let Some(tok) = token {
        sqlx::query(
            "DELETE FROM staff_push_tokens WHERE restaurant_id = $1 AND staff_id = $2 AND push_token = $3",
        )
        .bind(tenant.restaurant_id)
        .bind(staff_id)
        .bind(tok)
        .execute(&pool)
        .await?
    } else {
        sqlx::query("DELETE FROM staff_push_tokens WHERE restaurant_id = $1 AND staff_id = $2")
            .bind(tenant.restaurant_id)
            .bind(staff_id)
            .execute(&pool)
            .await?
    };

    Ok(Json(ApiResponse::success(json!({
        "deleted": res.rows_affected(),
    }))))
}

pub async fn register_push_token(
    State(pool): State<PgPool>,
    tenant: TenantContext,
    Json(req): Json<RegisterPushTokenRequest>,
) -> Result<impl IntoResponse, AppError> {
    let token = req.push_token.trim();
    if token.is_empty() {
        return Err(AppError::BadRequest("push_token is required".into()));
    }
    let platform = if req.platform.trim().is_empty() {
        "expo"
    } else {
        req.platform.trim()
    };
    let staff_id = resolve_pg_staff_id(&pool, tenant.restaurant_id, tenant.user.user_id)
        .await?
        .unwrap_or(tenant.user.user_id);

    let row_id = sqlx::query_scalar::<_, Uuid>(
        r#"
        INSERT INTO staff_push_tokens (restaurant_id, staff_id, push_token, platform, updated_at)
        VALUES ($1, $2, $3, $4, NOW())
        ON CONFLICT (restaurant_id, staff_id, push_token)
        DO UPDATE SET platform = EXCLUDED.platform, updated_at = NOW()
        RETURNING id
        "#,
    )
    .bind(tenant.restaurant_id)
    .bind(staff_id)
    .bind(token)
    .bind(platform)
    .fetch_one(&pool)
    .await?;

    Ok(Json(ApiResponse::success(json!({
        "id": row_id,
        "restaurant_id": tenant.restaurant_id,
        "staff_id": staff_id,
        "push_token": token,
        "platform": platform,
    }))))
}

pub async fn create_order_ready_alert_pg(
    pool: &PgPool,
    restaurant_id: Uuid,
    order_id: Uuid,
    order: &Order,
) {
    let Some(table_id) = order.table_id else {
        return;
    };
    let Ok(Some((table_number, section, table_session, table_waiter, table_staff))) =
        sqlx::query_as::<_, (String, String, Option<String>, Option<Uuid>, Option<Uuid>)>(
            "SELECT COALESCE(table_number, number), section, current_seating_session_id, assigned_waiter_id, assigned_staff_id FROM tables WHERE restaurant_id = $1 AND id = $2",
        )
        .bind(restaurant_id)
        .bind(table_id)
        .fetch_optional(pool)
        .await
    else {
        return;
    };

    let session_id = order
        .seating_session_id
        .map(|u| u.to_string())
        .or(table_session);
    let server_floor_waiter = match order.server_staff_id {
        Some(sid) => sqlx::query_scalar::<_, Uuid>(
            "SELECT id FROM staff_members WHERE id = $1 AND restaurant_id = $2 AND is_active = true AND UPPER(role) IN ('WAITER','CAPTAIN','STAFF')",
        )
        .bind(sid)
        .bind(restaurant_id)
        .fetch_optional(pool)
        .await
        .ok()
        .flatten(),
        None => None,
    };
    let waiter_id = order
        .assigned_waiter_id
        .or(server_floor_waiter)
        .or(table_waiter);
    let waiter_id = match waiter_id {
        Some(w) => Some(w),
        None => resolve_table_waiter_pg(
            pool,
            restaurant_id,
            table_id,
            session_id.as_deref(),
            table_waiter,
            table_staff,
            &section,
        )
        .await
        .ok()
        .flatten(),
    };
    let Some(wid) = waiter_id else {
        return;
    };

    let note = format!("Order {} is ready for pickup", order.order_number);
    let Ok(mut created) = sqlx::query_as::<_, ServiceRequestRow>(
        r#"
        INSERT INTO service_requests (
            restaurant_id, table_id, seating_session_id, assigned_waiter_id, request_type, note, status
        )
        VALUES ($1, $2, $3, $4, 'ORDER_READY', $5, 'PENDING')
        RETURNING id, restaurant_id, table_id, seating_session_id, assigned_waiter_id,
                  request_type, note, status, acknowledged_by, created_at, updated_at,
                  NULL::text AS table_number
        "#,
    )
    .bind(restaurant_id)
    .bind(table_id)
    .bind(&session_id)
    .bind(wid)
    .bind(&note)
    .fetch_one(pool)
    .await
    else {
        return;
    };
    created.table_number = Some(table_number.clone());
    crate::ws::broadcast_service_request_created(&created);

    let tokens = fetch_staff_push_tokens_pg(pool, restaurant_id, wid).await;
    if !tokens.is_empty() {
        let (title, body) =
            service_request_notification_copy("ORDER_READY", &table_number, Some(&note));
        dispatch_expo_push(
            tokens,
            title,
            body,
            json!({
                "service_request_id": created.id,
                "order_id": order_id,
                "table_id": table_id,
                "table_number": table_number,
                "request_type": "ORDER_READY",
            }),
        );
    }
}
