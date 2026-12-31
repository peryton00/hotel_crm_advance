use axum::{
    extract::{Path, Query, State},
    response::IntoResponse,
    Json,
};
use serde::Deserialize;
use sqlx::PgPool;
use uuid::Uuid;

use crate::{
    auth::TenantContext,
    error::AppError,
    models::{
        common::{ApiResponse, PaginationQuery},
        order::{CreateOrderRequest, UpdateOrderItemsRequest, UpdateOrderStatusRequest},
    },
    repositories::OrderRepository,
    routes::auth_routes::verify_password,
};

#[derive(Debug, Deserialize)]
pub struct ListOrdersQuery {
    pub status: Option<String>,
    pub days: Option<i64>,
    #[serde(flatten)]
    pub pagination: PaginationQuery,
}

pub async fn list_orders(
    State(pool): State<PgPool>,
    tenant: TenantContext,
    Query(query): Query<ListOrdersQuery>,
) -> Result<impl IntoResponse, AppError> {
    let orders = OrderRepository::list_orders(
        &pool,
        tenant.restaurant_id,
        query.status,
        query.days,
        query.pagination,
    )
    .await?;

    Ok(Json(ApiResponse::success(orders)))
}

pub async fn create_order(
    State(pool): State<PgPool>,
    tenant: TenantContext,
    Json(req): Json<CreateOrderRequest>,
) -> Result<impl IntoResponse, AppError> {
    let is_floor_waiter = matches!(
        tenant.staff_role.to_uppercase().as_str(),
        "WAITER" | "CAPTAIN" | "STAFF"
    );
    let order = OrderRepository::create_order(
        &pool,
        tenant.restaurant_id,
        Some(tenant.user.user_id),
        Some(tenant.staff_role.as_str()),
        req,
    )
    .await?;

    crate::ws::broadcast_new_order(&order);
    if is_floor_waiter {
        if let Some(table_id) = order.order.table_id {
            let t_num = sqlx::query_scalar::<_, String>(
                "SELECT COALESCE(table_number, number) FROM tables WHERE id = $1 AND restaurant_id = $2",
            )
            .bind(table_id)
            .bind(tenant.restaurant_id)
            .fetch_optional(&pool)
            .await
            .ok()
            .flatten()
            .unwrap_or_default();
            crate::ws::broadcast_table_status(
                table_id,
                &t_num,
                "OCCUPIED",
                true,
                order.order.seating_session_id,
            );
            crate::ws::broadcast_table_waiter_assigned(
                table_id,
                &t_num,
                order
                    .order
                    .seating_session_id
                    .map(|u| u.to_string())
                    .as_deref(),
                order.order.assigned_waiter_id,
            );
        }
    }

    Ok(Json(ApiResponse::success(order)))
}

pub async fn get_order(
    State(pool): State<PgPool>,
    tenant: TenantContext,
    Path(order_id): Path<Uuid>,
) -> Result<impl IntoResponse, AppError> {
    let order = OrderRepository::get_order(&pool, tenant.restaurant_id, order_id).await?;
    match order {
        Some(o) => Ok(Json(ApiResponse::success(o))),
        None => Err(AppError::NotFound("Order not found".to_string())),
    }
}

pub async fn update_order_status(
    State(pool): State<PgPool>,
    tenant: TenantContext,
    Path(order_id): Path<Uuid>,
    Json(req): Json<UpdateOrderStatusRequest>,
) -> Result<impl IntoResponse, AppError> {
    let order = OrderRepository::update_status(
        &pool,
        tenant.restaurant_id,
        order_id,
        &req.status,
        req.notes,
        Some(tenant.user.user_id),
    )
    .await?;

    if req.status.eq_ignore_ascii_case("SERVED") {
        if let Some(tid) = order.order.table_id {
            if let Ok(updated_reqs) = sqlx::query_as::<_, crate::push::ServiceRequestRow>(
                "UPDATE service_requests SET status = 'DONE', updated_at = NOW()
                 WHERE restaurant_id = $1 AND table_id = $2 AND request_type = 'ORDER_READY'
                 AND status IN ('PENDING', 'ACKNOWLEDGED')
                 AND ($3::uuid IS NULL OR seating_session_id IS NULL OR seating_session_id = $3)
                 RETURNING id, restaurant_id, table_id, seating_session_id, assigned_waiter_id,
                           request_type, note, status, acknowledged_by, created_at, updated_at",
            )
            .bind(tenant.restaurant_id)
            .bind(tid)
            .bind(order.order.seating_session_id)
            .fetch_all(&pool)
            .await
            {
                for sr in updated_reqs {
                    crate::ws::broadcast_service_request_updated(&sr);
                }
            }
        }
    }

    Ok(Json(ApiResponse::success(order)))
}

pub async fn update_order_items(
    State(pool): State<PgPool>,
    tenant: TenantContext,
    Path(order_id): Path<Uuid>,
    Json(req): Json<UpdateOrderItemsRequest>,
) -> Result<impl IntoResponse, AppError> {
    let order = OrderRepository::update_items(
        &pool,
        tenant.restaurant_id,
        order_id,
        req,
        Some(tenant.user.user_id),
    )
    .await?;

    crate::ws::broadcast_order_status(
        order.order.id,
        order.order.table_id,
        None,
        &order.order.status,
        Some(&order.order.payment_status),
    );

    Ok(Json(ApiResponse::success(order)))
}

#[derive(Debug, Deserialize)]
pub struct AssignOrderServerRequest {
    pub server_staff_id: Option<Uuid>,
    pub admin_password: Option<String>,
}

pub async fn assign_order_server(
    State(pool): State<PgPool>,
    tenant: TenantContext,
    Path(order_id): Path<Uuid>,
    Json(req): Json<AssignOrderServerRequest>,
) -> Result<impl IntoResponse, AppError> {
    let order_opt = OrderRepository::get_order(&pool, tenant.restaurant_id, order_id).await?;
    let existing_order = match order_opt {
        Some(o) => o.order,
        None => return Err(AppError::NotFound("Order not found".to_string())),
    };

    if existing_order.status.eq_ignore_ascii_case("completed")
        || existing_order.payment_status.eq_ignore_ascii_case("paid")
    {
        let is_admin_role = tenant.staff_role.to_uppercase() == "ADMIN";
        let mut authorized = is_admin_role;
        if !authorized {
            if let Some(ref pwd) = req.admin_password {
                let trimmed = pwd.trim();
                let admin_row: Option<(String,)> = sqlx::query_as(
                    r#"
                    SELECT pin_hash FROM staff_members
                    WHERE restaurant_id=$1 AND role = 'ADMIN' AND is_active = true
                    ORDER BY created_at ASC
                    LIMIT 1
                    "#,
                )
                .bind(tenant.restaurant_id)
                .fetch_optional(&pool)
                .await?;

                authorized = admin_row.is_some_and(|(hash,)| verify_password(&hash, trimmed));
            }
        }

        if !authorized {
            return Err(AppError::Forbidden(
                "Completed orders require admin password to change serving staff".to_string(),
            ));
        }
    }

    let order =
        OrderRepository::assign_server(&pool, tenant.restaurant_id, order_id, req.server_staff_id)
            .await?;

    Ok(Json(ApiResponse::success(order)))
}

pub async fn assign_order_waiter(
    State(pool): State<PgPool>,
    tenant: TenantContext,
    Path(order_id): Path<Uuid>,
    Json(req): Json<crate::push::AssignWaiterRequest>,
) -> Result<impl IntoResponse, AppError> {
    if !matches!(
        tenant.staff_role.to_uppercase().as_str(),
        "ADMIN" | "MANAGER"
    ) {
        return Err(AppError::Forbidden("Admin or Manager role required".into()));
    }
    let valid_waiter_id = match req.assigned_waiter_id {
        Some(id) => Some(
            sqlx::query_scalar::<_, Uuid>(
                "SELECT id FROM staff_members WHERE restaurant_id = $1 AND is_active = true AND (id = $2 OR auth_user_id = $2) LIMIT 1",
            )
            .bind(tenant.restaurant_id)
            .bind(id)
            .fetch_optional(&pool)
            .await?
            .ok_or_else(|| AppError::BadRequest("Unknown or inactive staff member".into()))?,
        ),
        None => None,
    };

    let updated = sqlx::query_scalar::<_, Uuid>(
        "UPDATE orders SET assigned_waiter_id = $3, server_staff_id = $3, updated_at = NOW() WHERE restaurant_id = $1 AND id = $2 RETURNING id",
    )
    .bind(tenant.restaurant_id)
    .bind(order_id)
    .bind(valid_waiter_id)
    .fetch_optional(&pool)
    .await?
    .ok_or_else(|| AppError::NotFound("Order not found".into()))?;

    let order = OrderRepository::get_order(&pool, tenant.restaurant_id, updated)
        .await?
        .ok_or_else(|| AppError::NotFound("Order not found".into()))?;

    crate::ws::broadcast_new_order(&order);
    if let Some(tid) = order.order.table_id {
        if let Some((tbl_num, sess_id)) = sqlx::query_as::<_, (String, Option<Uuid>)>(
            "UPDATE tables SET assigned_waiter_id = $3, updated_at = NOW() WHERE restaurant_id = $1 AND id = $2 RETURNING COALESCE(table_number, number), current_seating_session_id",
        )
        .bind(tenant.restaurant_id)
        .bind(tid)
        .bind(valid_waiter_id)
        .fetch_optional(&pool)
        .await?
        {
            let sess_str = sess_id.map(|u| u.to_string());
            crate::ws::broadcast_table_waiter_assigned(
                tid,
                &tbl_num,
                sess_str.as_deref(),
                valid_waiter_id,
            );
        }
    }

    Ok(Json(ApiResponse::success(order)))
}
