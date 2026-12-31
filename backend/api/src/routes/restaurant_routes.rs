use axum::{
    extract::{Path, State},
    response::IntoResponse,
    Json,
};
use chrono::Utc;
use serde::Deserialize;
use serde_json::json;
use sqlx::PgPool;
use uuid::Uuid;

use crate::{
    auth::TenantContext,
    error::AppError,
    models::{
        common::ApiResponse,
        restaurant::{
            StaffAttendance, StaffMember, StaffPerformanceSummary, UpdateRestaurantPayload,
        },
    },
    repositories::RestaurantRepository,
};

#[derive(Debug, Deserialize)]
pub struct CreateStaffPayload {
    pub name: String,
    pub role: String,
    pub login_id: Option<String>,
    pub email: Option<String>,
    pub phone: Option<String>,
    pub password: String, // Secret password created by admin
    pub shift: Option<String>,
    pub assigned_section: Option<String>,
    pub monthly_salary_paise: Option<i64>,
    pub payroll_cycle_start_day: Option<i32>,
    pub permissions: Option<Vec<String>>,
}

#[derive(Debug, Deserialize)]
pub struct UpdateStaffPayload {
    pub name: Option<String>,
    pub role: Option<String>,
    pub login_id: Option<String>,
    pub email: Option<String>,
    pub phone: Option<String>,
    pub password: Option<String>, // If provided, secretly updates password in Supabase
    pub shift: Option<String>,
    pub assigned_section: Option<String>,
    pub is_active: Option<bool>,
    pub monthly_salary_paise: Option<i64>,
    pub payroll_cycle_start_day: Option<i32>,
    pub permissions: Option<Vec<String>>,
}

#[derive(Debug, Deserialize)]
pub struct MarkAttendancePayload {
    pub staff_id: Uuid,
    pub attendance_date: String, // YYYY-MM-DD
    pub status: String,          // PRESENT, HALF_DAY, ABSENT, PAID_LEAVE
    pub notes: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct AttendanceQuery {
    pub staff_id: Option<Uuid>,
    pub month: Option<String>, // e.g. 2026-11
    pub date: Option<String>,  // e.g. 2026-11-07
}

#[derive(Debug, Deserialize)]
pub struct UpdateMyProfilePayload {
    pub phone: String,
}

#[derive(Debug, Deserialize)]
pub struct UpdateMyPasswordPayload {
    pub current_password: String,
    pub new_password: String,
}

pub async fn get_current_restaurant(
    State(pool): State<PgPool>,
    tenant: TenantContext,
) -> Result<impl IntoResponse, AppError> {
    let restaurant = RestaurantRepository::get_by_id(&pool, tenant.restaurant_id).await?;
    match restaurant {
        Some(r) => Ok(Json(ApiResponse::success(r))),
        None => Err(AppError::NotFound(
            "Restaurant profile not found".to_string(),
        )),
    }
}

pub async fn update_current_restaurant(
    State(pool): State<PgPool>,
    tenant: TenantContext,
    Json(payload): Json<UpdateRestaurantPayload>,
) -> Result<impl IntoResponse, AppError> {
    if tenant.staff_role.to_uppercase() != "ADMIN" {
        return Err(AppError::Forbidden(
            "Access Denied: Only Administrator can update restaurant settings".to_string(),
        ));
    }

    let updated = RestaurantRepository::update(&pool, tenant.restaurant_id, &payload).await?;
    match updated {
        Some(r) => Ok(Json(ApiResponse::success(r))),
        None => Err(AppError::NotFound(
            "Restaurant profile not found".to_string(),
        )),
    }
}

pub async fn list_staff_members(
    State(pool): State<PgPool>,
    tenant: TenantContext,
) -> Result<impl IntoResponse, AppError> {
    let staff = RestaurantRepository::list_staff(&pool, tenant.restaurant_id).await?;
    Ok(Json(ApiResponse::success(staff)))
}

pub async fn create_staff_member(
    State(pool): State<PgPool>,
    tenant: TenantContext,
    Json(payload): Json<CreateStaffPayload>,
) -> Result<impl IntoResponse, AppError> {
    if tenant.staff_role.to_uppercase() != "ADMIN" {
        return Err(AppError::Forbidden(
            "Access Denied: Only Admin can create staff accounts and credentials".to_string(),
        ));
    }

    if payload.name.trim().is_empty() || payload.password.trim().is_empty() {
        return Err(AppError::BadRequest(
            "Staff name and secret password are required".to_string(),
        ));
    }

    let id = Uuid::new_v4();
    let name = payload.name.trim().to_string();
    let login_id = payload
        .login_id
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| {
            payload
                .email
                .clone()
                .filter(|s| !s.trim().is_empty())
                .unwrap_or_else(|| name.to_lowercase().replace(' ', "."))
        });
    let phone = payload.phone.filter(|s| !s.trim().is_empty());
    let phone_e164 = phone.clone().unwrap_or_else(|| "+919000000000".to_string());
    let role = payload.role.trim().to_uppercase();
    let shift = payload
        .shift
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| "General Shift".to_string());
    let assigned_section = payload
        .assigned_section
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| "Main Dining Floor".to_string());
    let secret_password = payload.password.trim().to_string();
    let hashed_pin =
        crate::routes::auth_routes::hash_password(&secret_password).map_err(AppError::Internal)?;
    let monthly_salary = payload.monthly_salary_paise.unwrap_or(1500000);
    let cycle_start_day = payload.payroll_cycle_start_day.unwrap_or(1).clamp(1, 28);
    let perms_val = if role.to_uppercase() == "ADMIN" {
        serde_json::json!(["*"])
    } else {
        serde_json::json!(payload.permissions.unwrap_or_else(|| vec![
            "pos:orders:create".to_string(),
            "pos:bills:settle".to_string(),
        ]))
    };

    sqlx::query(
        r#"
        INSERT INTO staff_members (
            id, restaurant_id, name, role, email, phone, phone_e164,
            pin_hash, is_active, shift, assigned_section, login_id, monthly_salary_paise, payroll_cycle_start_day, permissions, updated_at
        ) VALUES (
            $1, $2, $3, $4, $5, $6, $7, $8, true, $9, $10, $11, $12, $13, $14, NOW()
        )
        "#,
    )
    .bind(id)
    .bind(tenant.restaurant_id)
    .bind(&name)
    .bind(&role)
    .bind(&payload.email)
    .bind(&phone)
    .bind(&phone_e164)
    .bind(&hashed_pin)
    .bind(&shift)
    .bind(&assigned_section)
    .bind(&login_id)
    .bind(monthly_salary)
    .bind(cycle_start_day)
    .bind(&perms_val)
    .execute(&pool)
    .await?;

    let created = StaffMember {
        id,
        restaurant_id: tenant.restaurant_id,
        auth_user_id: None,
        name,
        role,
        email: payload.email,
        phone,
        is_active: true,
        is_on_duty: true,
        shift: Some(shift),
        assigned_section: Some(assigned_section),
        login_id: Some(login_id),
        monthly_salary_paise: Some(monthly_salary),
        payroll_cycle_start_day: Some(cycle_start_day),
        permissions: Some(perms_val),
        created_at: Utc::now(),
        updated_at: Utc::now(),
    };

    Ok(Json(ApiResponse::success(created)))
}

pub async fn update_staff_member(
    State(pool): State<PgPool>,
    Path(id): Path<Uuid>,
    tenant: TenantContext,
    Json(payload): Json<UpdateStaffPayload>,
) -> Result<impl IntoResponse, AppError> {
    if tenant.staff_role.to_uppercase() != "ADMIN" {
        return Err(AppError::Forbidden(
            "Access Denied: Only Admin can update staff accounts and reset passwords".to_string(),
        ));
    }

    let new_hash = payload
        .password
        .as_deref()
        .map(str::trim)
        .filter(|password| !password.is_empty())
        .map(crate::routes::auth_routes::hash_password)
        .transpose()
        .map_err(AppError::Internal)?;

    sqlx::query(
        r#"
        UPDATE staff_members
        SET name = COALESCE($1, name),
            role = COALESCE($2, role),
            email = COALESCE($3, email),
            phone = COALESCE($4, phone),
            shift = COALESCE($5, shift),
            assigned_section = COALESCE($6, assigned_section),
            login_id = COALESCE($7, login_id),
            is_active = COALESCE($8, is_active),
            monthly_salary_paise = COALESCE($9, monthly_salary_paise),
            payroll_cycle_start_day = COALESCE($10, payroll_cycle_start_day),
            pin_hash = COALESCE($13, pin_hash), permissions = COALESCE($14, permissions),
            updated_at = NOW()
        WHERE id = $11 AND restaurant_id = $12
        "#,
    )
    .bind(&payload.name)
    .bind(&payload.role)
    .bind(&payload.email)
    .bind(&payload.phone)
    .bind(&payload.shift)
    .bind(&payload.assigned_section)
    .bind(&payload.login_id)
    .bind(payload.is_active)
    .bind(payload.monthly_salary_paise)
    .bind(payload.payroll_cycle_start_day)
    .bind(id)
    .bind(tenant.restaurant_id)
    .bind(new_hash)
    .bind(payload.permissions.as_ref().map(|p| serde_json::json!(p)))
    .execute(&pool)
    .await?;

    let staff = RestaurantRepository::get_staff_by_id(&pool, id, tenant.restaurant_id).await?;
    match staff {
        Some(s) => Ok(Json(ApiResponse::success(s))),
        None => Err(AppError::NotFound("Staff member not found".to_string())),
    }
}

pub async fn delete_staff_member(
    State(pool): State<PgPool>,
    Path(id): Path<Uuid>,
    tenant: TenantContext,
) -> Result<impl IntoResponse, AppError> {
    if tenant.staff_role.to_uppercase() != "ADMIN" {
        return Err(AppError::Forbidden(
            "Access Denied: Only Admin can deactivate staff accounts".to_string(),
        ));
    }

    sqlx::query(
        "UPDATE staff_members SET is_active = false, updated_at = NOW() WHERE id = $1 AND restaurant_id = $2",
    )
    .bind(id)
    .bind(tenant.restaurant_id)
    .execute(&pool)
    .await?;

    Ok(Json(ApiResponse::success(json!({ "deleted": true }))))
}

pub async fn mark_staff_attendance(
    State(pool): State<PgPool>,
    tenant: TenantContext,
    Json(payload): Json<MarkAttendancePayload>,
) -> Result<impl IntoResponse, AppError> {
    let date = chrono::NaiveDate::parse_from_str(payload.attendance_date.trim(), "%Y-%m-%d")
        .map_err(|_| {
            AppError::BadRequest("Invalid date format, expected YYYY-MM-DD".to_string())
        })?;
    // The restaurant operates in local time (e.g. Asia/Kolkata UTC+5:30).
    // Using raw Utc::now().date_naive() falsely rejects attendance marked after midnight local time.
    let max_allowed_date = std::cmp::max(
        chrono::Local::now().date_naive(),
        (chrono::Utc::now() + chrono::Duration::hours(14)).date_naive(),
    );
    if date > max_allowed_date {
        return Err(AppError::BadRequest(
            "Cannot mark attendance for future dates".to_string(),
        ));
    }
    let status = payload.status.trim().to_uppercase();

    let record = sqlx::query_as::<_, StaffAttendance>(
        r#"
        INSERT INTO staff_attendance (
            restaurant_id, staff_id, attendance_date, status, notes, updated_at
        ) VALUES ($1, $2, $3, $4, $5, NOW())
        ON CONFLICT (restaurant_id, staff_id, attendance_date)
        DO UPDATE SET status = EXCLUDED.status, notes = EXCLUDED.notes, updated_at = NOW()
        RETURNING id, restaurant_id, staff_id, attendance_date, status, check_in_time, check_out_time, notes, created_at, updated_at
        "#,
    )
    .bind(tenant.restaurant_id)
    .bind(payload.staff_id)
    .bind(date)
    .bind(&status)
    .bind(payload.notes)
    .fetch_one(&pool)
    .await?;

    Ok(Json(ApiResponse::success(record)))
}

pub async fn list_staff_attendance(
    State(pool): State<PgPool>,
    tenant: TenantContext,
    axum::extract::Query(query): axum::extract::Query<AttendanceQuery>,
) -> Result<impl IntoResponse, AppError> {
    let records = sqlx::query_as::<_, StaffAttendance>(
        r#"
        SELECT id, restaurant_id, staff_id, attendance_date, status, check_in_time, check_out_time, notes, created_at, updated_at
        FROM staff_attendance
        WHERE restaurant_id = $1
          AND ($2::uuid IS NULL OR staff_id = $2)
          AND ($3::text IS NULL OR to_char(attendance_date, 'YYYY-MM') = $3)
          AND ($4::date IS NULL OR attendance_date = $4)
        ORDER BY attendance_date DESC, staff_id ASC
        "#,
    )
    .bind(tenant.restaurant_id)
    .bind(query.staff_id)
    .bind(query.month)
    .bind(query.date.and_then(|d| chrono::NaiveDate::parse_from_str(&d, "%Y-%m-%d").ok()))
    .fetch_all(&pool)
    .await?;

    Ok(Json(ApiResponse::success(records)))
}

pub async fn get_staff_performance(
    State(pool): State<PgPool>,
    tenant: TenantContext,
    axum::extract::Query(query): axum::extract::Query<AttendanceQuery>,
) -> Result<impl IntoResponse, AppError> {
    use chrono::Datelike;
    let month_str = match query.month {
        Some(month) => month,
        None => sqlx::query_scalar(
            "SELECT to_char(now() AT TIME ZONE timezone,'YYYY-MM') FROM restaurants WHERE id=$1",
        )
        .bind(tenant.restaurant_id)
        .fetch_one(&pool)
        .await?,
    };
    let start_bound = chrono::NaiveDate::parse_from_str(&format!("{month_str}-01"), "%Y-%m-%d")
        .map_err(|_| AppError::BadRequest("Use YYYY-MM for the payroll month.".into()))?;
    let following = start_bound
        .checked_add_months(chrono::Months::new(1))
        .ok_or_else(|| AppError::BadRequest("Payroll month out of range.".into()))?;
    let (year, month) = (start_bound.year(), start_bound.month());
    let (next_year, next_month) = (following.year(), following.month());
    // A payroll cycle can begin as late as day 28.
    let end_bound = following.with_day(28).unwrap();

    let staff_members = RestaurantRepository::list_staff(&pool, tenant.restaurant_id).await?;

    let attendance_rows = sqlx::query_as::<_, StaffAttendance>(
        r#"
        SELECT id, restaurant_id, staff_id, attendance_date, status, check_in_time, check_out_time, notes, created_at, updated_at
        FROM staff_attendance
        WHERE restaurant_id = $1
          AND attendance_date >= $2 AND attendance_date <= $3
        "#,
    )
    .bind(tenant.restaurant_id)
    .bind(start_bound)
    .bind(end_bound)
    .fetch_all(&pool)
    .await
    .unwrap_or_default();

    let order_stats =
        sqlx::query_as::<_, (Uuid, i64, chrono::DateTime<chrono::Utc>, Option<String>)>(
            r#"
        SELECT COALESCE(assigned_waiter_id, server_staff_id) AS waiter_id,
               total_amount_paise,
               created_at,
               seating_session_id::text AS seating_session_id
        FROM orders
        WHERE restaurant_id = $1
          AND COALESCE(assigned_waiter_id, server_staff_id) IS NOT NULL
          AND UPPER(payment_status) = 'PAID'
          AND UPPER(status) != 'CANCELLED'
          AND created_at >= $2::timestamptz
          AND created_at <= ($3::timestamptz + INTERVAL '1 day')
        "#,
        )
        .bind(tenant.restaurant_id)
        .bind(start_bound.and_hms_opt(0, 0, 0).unwrap().and_utc())
        .bind(end_bound.and_hms_opt(23, 59, 59).unwrap().and_utc())
        .fetch_all(&pool)
        .await
        .unwrap_or_default();

    let mut att_map: std::collections::HashMap<Uuid, Vec<StaffAttendance>> =
        std::collections::HashMap::new();
    for att in attendance_rows {
        att_map.entry(att.staff_id).or_default().push(att);
    }

    type PaidOrderStat = (i64, chrono::DateTime<chrono::Utc>, Option<String>);
    let mut order_list_map: std::collections::HashMap<Uuid, Vec<PaidOrderStat>> =
        std::collections::HashMap::new();
    for (sid, total, dt, session_id) in order_stats {
        order_list_map
            .entry(sid)
            .or_default()
            .push((total, dt, session_id));
    }

    let total_days_in_month = (following - start_bound).num_days();

    let mut performance_list = Vec::new();
    for member in staff_members {
        let cycle_start_day = member.payroll_cycle_start_day.unwrap_or(1).clamp(1, 28);

        let (cycle_start, cycle_end) = if cycle_start_day == 1 {
            let s = chrono::NaiveDate::from_ymd_opt(year, month, 1).unwrap();
            let e = chrono::NaiveDate::from_ymd_opt(next_year, next_month, 1)
                .unwrap()
                .pred_opt()
                .unwrap_or(s);
            (s, e)
        } else {
            let s = chrono::NaiveDate::from_ymd_opt(year, month, cycle_start_day as u32).unwrap();
            let e = chrono::NaiveDate::from_ymd_opt(
                next_year,
                next_month,
                (cycle_start_day - 1) as u32,
            )
            .unwrap();
            (s, e)
        };

        let atts = att_map.remove(&member.id).unwrap_or_default();
        let mut present = 0.0;
        let mut half = 0;
        let mut absent = 0;
        let mut leave = 0;

        for a in atts {
            if a.attendance_date >= cycle_start && a.attendance_date <= cycle_end {
                match a.status.to_uppercase().as_str() {
                    "PRESENT" => present += 1.0,
                    "HALF_DAY" => {
                        present += 0.5;
                        half += 1;
                    }
                    "PAID_LEAVE" | "LEAVE" => {
                        present += 1.0;
                        leave += 1;
                    }
                    "ABSENT" => absent += 1,
                    _ => {}
                }
            }
        }

        let salary_paise = member.monthly_salary_paise.unwrap_or(1500000);
        let effective_working_days = present;
        let per_day_paise = salary_paise as f64 / total_days_in_month as f64;
        let calculated_salary_paise = (per_day_paise * effective_working_days).round() as i64;

        let staff_orders = order_list_map.remove(&member.id).unwrap_or_default();
        let mut orders_count = 0i64;
        let mut orders_tot = 0i64;
        let mut served_sessions: std::collections::HashSet<String> =
            std::collections::HashSet::new();
        for (amt, dt, session_id) in staff_orders {
            let o_date = dt.date_naive();
            if o_date >= cycle_start && o_date <= cycle_end {
                orders_count += 1;
                orders_tot += amt;
                if let Some(sid) = session_id.filter(|s| !s.is_empty()) {
                    served_sessions.insert(sid);
                }
            }
        }

        performance_list.push(StaffPerformanceSummary {
            staff_id: member.id,
            staff_name: member.name,
            role: member.role,
            shift: member.shift,
            monthly_salary_paise: salary_paise,
            total_days_in_month,
            present_days: present,
            half_days: half,
            absent_days: absent,
            leave_days: leave,
            effective_working_days,
            calculated_salary_paise,
            orders_served_count: orders_count,
            tables_served_count: served_sessions.len() as i64,
            orders_served_total_paise: orders_tot,
            payroll_cycle_start_day: Some(cycle_start_day),
            cycle_start_date: Some(cycle_start.to_string()),
            cycle_end_date: Some(cycle_end.to_string()),
        });
    }

    Ok(Json(ApiResponse::success(performance_list)))
}

pub async fn restaurant_heartbeat(
    State(pool): State<PgPool>,
    tenant: TenantContext,
) -> Result<impl IntoResponse, AppError> {
    sqlx::query(
        r#"
        INSERT INTO restaurant_heartbeats (restaurant_id, is_online, last_seen_at, metadata)
        VALUES ($1, true, NOW(), '{"source": "admin_crm", "version": "1.0.0"}'::jsonb)
        ON CONFLICT (restaurant_id) DO UPDATE SET
            is_online = true,
            last_seen_at = NOW(),
            metadata = EXCLUDED.metadata
        "#,
    )
    .bind(tenant.restaurant_id)
    .execute(&pool)
    .await?;

    crate::ws::broadcast_restaurant_status(tenant.restaurant_id, true);

    Ok(Json(ApiResponse::success(serde_json::json!({
        "status": "online",
        "restaurant_id": tenant.restaurant_id,
        "timestamp": chrono::Utc::now()
    }))))
}

async fn resolve_caller_staff(
    pool: &PgPool,
    tenant: &TenantContext,
) -> Result<StaffMember, AppError> {
    sqlx::query_as::<_, StaffMember>(
        r#"
        SELECT id, restaurant_id, auth_user_id, name, role, email, phone, is_active,
               is_on_duty, shift, assigned_section, login_id, monthly_salary_paise,
               payroll_cycle_start_day, permissions, created_at, updated_at
        FROM staff_members
        WHERE restaurant_id = $1 AND (id = $2 OR auth_user_id = $2) AND is_active = true
        LIMIT 1
        "#,
    )
    .bind(tenant.restaurant_id)
    .bind(tenant.user.user_id)
    .fetch_optional(pool)
    .await?
    .ok_or_else(|| AppError::Unauthorized("Staff account is inactive or unavailable".into()))
}

fn staff_profile_json(member: &StaffMember) -> serde_json::Value {
    json!({
        "id": member.id,
        "name": member.name,
        "role": member.role,
        "login_id": member.login_id,
        "phone": member.phone,
        "shift": member.shift,
        "assigned_section": member.assigned_section,
        "is_on_duty": member.is_on_duty,
    })
}

#[derive(Debug, Deserialize)]
pub struct MySummaryQuery {
    pub month: Option<String>,
}

pub async fn get_my_summary(
    State(pool): State<PgPool>,
    tenant: TenantContext,
    axum::extract::Query(q): axum::extract::Query<MySummaryQuery>,
) -> Result<impl IntoResponse, AppError> {
    use chrono::Datelike;

    let member = resolve_caller_staff(&pool, &tenant).await?;

    let (tz, default_month): (String, String) = sqlx::query_as(
        "SELECT COALESCE(NULLIF(timezone, ''), 'Asia/Kolkata'), to_char(now() AT TIME ZONE COALESCE(NULLIF(timezone, ''), 'Asia/Kolkata'), 'YYYY-MM') FROM restaurants WHERE id = $1",
    )
    .bind(tenant.restaurant_id)
    .fetch_one(&pool)
    .await?;

    let month_str = q
        .month
        .filter(|m| !m.trim().is_empty())
        .unwrap_or(default_month);
    let first = chrono::NaiveDate::parse_from_str(&format!("{month_str}-01"), "%Y-%m-%d")
        .map_err(|_| AppError::BadRequest("Use YYYY-MM for the month".into()))?;
    let following = first
        .checked_add_months(chrono::Months::new(1))
        .ok_or_else(|| AppError::Internal("Payroll month out of range".into()))?;
    let month_end = following.pred_opt().unwrap_or(first);
    let cycle_start_day = member.payroll_cycle_start_day.unwrap_or(1).clamp(1, 28) as u32;
    let (cycle_start, cycle_end) = if cycle_start_day == 1 {
        let e = following.pred_opt().unwrap_or(first);
        (first, e)
    } else {
        let s = chrono::NaiveDate::from_ymd_opt(first.year(), first.month(), cycle_start_day)
            .unwrap_or(first);
        let e = chrono::NaiveDate::from_ymd_opt(
            following.year(),
            following.month(),
            cycle_start_day - 1,
        )
        .unwrap_or(following);
        (s, e)
    };

    let (present, half, absent, leave): (i64, i64, i64, i64) = sqlx::query_as(
        r#"
        SELECT
            COUNT(*) FILTER (WHERE UPPER(status) = 'PRESENT'),
            COUNT(*) FILTER (WHERE UPPER(status) = 'HALF_DAY'),
            COUNT(*) FILTER (WHERE UPPER(status) = 'ABSENT'),
            COUNT(*) FILTER (WHERE UPPER(status) IN ('PAID_LEAVE', 'LEAVE'))
        FROM staff_attendance
        WHERE restaurant_id = $1 AND staff_id = $2 AND attendance_date BETWEEN $3 AND $4
        "#,
    )
    .bind(tenant.restaurant_id)
    .bind(member.id)
    .bind(cycle_start)
    .bind(cycle_end)
    .fetch_one(&pool)
    .await
    .unwrap_or((0, 0, 0, 0));

    let present_days = (present + leave) as f64 + (half as f64) * 0.5;

    let (orders_served_count, tables_served_count): (i64, i64) = sqlx::query_as(
        r#"
        SELECT
            COUNT(*)::bigint,
            COUNT(DISTINCT NULLIF(seating_session_id::text, ''))::bigint
        FROM orders
        WHERE restaurant_id = $1
          AND COALESCE(assigned_waiter_id, server_staff_id) = $2
          AND UPPER(payment_status) = 'PAID'
          AND UPPER(status) != 'CANCELLED'
          AND (created_at AT TIME ZONE $3)::date BETWEEN $4 AND $5
        "#,
    )
    .bind(tenant.restaurant_id)
    .bind(member.id)
    .bind(&tz)
    .bind(cycle_start)
    .bind(cycle_end)
    .fetch_one(&pool)
    .await
    .unwrap_or((0, 0));

    let active_claimed_tables_count: i64 = sqlx::query_scalar(
        r#"
        SELECT COUNT(*)::bigint
        FROM tables
        WHERE restaurant_id = $1
          AND assigned_waiter_id = $2
          AND COALESCE(current_seating_session_id, '') != ''
        "#,
    )
    .bind(tenant.restaurant_id)
    .bind(member.id)
    .fetch_one(&pool)
    .await
    .unwrap_or(0);

    let has_payroll_table: bool =
        sqlx::query_scalar("SELECT to_regclass('public.staff_payroll_entries') IS NOT NULL")
            .fetch_one(&pool)
            .await
            .unwrap_or(false);

    let payroll_entries: Vec<serde_json::Value> = if has_payroll_table {
        sqlx::query_scalar::<_, serde_json::Value>(
            r#"
            SELECT to_jsonb(e)
            FROM (
                SELECT id, restaurant_id, staff_id, entry_type, amount_paise, payroll_month,
                       payment_method, notes, recorded_by_staff_id, created_at
                FROM staff_payroll_entries
                WHERE restaurant_id = $1 AND staff_id = $2
                ORDER BY created_at DESC
                LIMIT 10
            ) e
            "#,
        )
        .bind(tenant.restaurant_id)
        .bind(member.id)
        .fetch_all(&pool)
        .await
        .unwrap_or_default()
    } else {
        Vec::new()
    };

    let att_rows: Vec<(chrono::NaiveDate, String)> = sqlx::query_as(
        "SELECT attendance_date, UPPER(status) FROM staff_attendance WHERE restaurant_id = $1 AND staff_id = $2 AND attendance_date BETWEEN $3 AND $4 ORDER BY attendance_date ASC",
    )
    .bind(tenant.restaurant_id)
    .bind(member.id)
    .bind(first)
    .bind(month_end)
    .fetch_all(&pool)
    .await
    .unwrap_or_default();

    let order_day_rows: Vec<(chrono::NaiveDate, i64, i64, i64)> = sqlx::query_as(
        r#"
        SELECT (created_at AT TIME ZONE $3)::date AS day_date,
               COUNT(*)::bigint,
               COUNT(DISTINCT NULLIF(seating_session_id::text, ''))::bigint,
               COALESCE(SUM(total_amount_paise), 0)::bigint
        FROM orders
        WHERE restaurant_id = $1
          AND COALESCE(assigned_waiter_id, server_staff_id) = $2
          AND UPPER(payment_status) = 'PAID'
          AND UPPER(status) != 'CANCELLED'
          AND (created_at AT TIME ZONE $3)::date BETWEEN $4 AND $5
        GROUP BY day_date
        ORDER BY day_date ASC
        "#,
    )
    .bind(tenant.restaurant_id)
    .bind(member.id)
    .bind(&tz)
    .bind(first)
    .bind(month_end)
    .fetch_all(&pool)
    .await
    .unwrap_or_default();

    let mut day_map: std::collections::BTreeMap<String, serde_json::Value> =
        std::collections::BTreeMap::new();
    for (d, st) in att_rows {
        let ds = d.to_string();
        day_map.insert(
            ds.clone(),
            serde_json::json!({
                "date": ds,
                "attendance_status": st,
                "orders_served_count": 0,
                "tables_served_count": 0,
                "sales_total_paise": 0,
            }),
        );
    }
    for (d, o_cnt, t_cnt, sales) in order_day_rows {
        let ds = d.to_string();
        let entry = day_map.entry(ds.clone()).or_insert_with(|| {
            serde_json::json!({
                "date": ds,
                "attendance_status": serde_json::Value::Null,
                "orders_served_count": 0,
                "tables_served_count": 0,
                "sales_total_paise": 0,
            })
        });
        if let Some(obj) = entry.as_object_mut() {
            obj.insert("orders_served_count".into(), serde_json::json!(o_cnt));
            obj.insert("tables_served_count".into(), serde_json::json!(t_cnt));
            obj.insert("sales_total_paise".into(), serde_json::json!(sales));
        }
    }
    let days: Vec<serde_json::Value> = day_map.into_values().collect();

    Ok(Json(ApiResponse::success(json!({
        "month": month_str,
        "days": days,
        "profile": staff_profile_json(&member),
        "attendance": {
            "cycle_start_date": cycle_start.to_string(),
            "cycle_end_date": cycle_end.to_string(),
            "present_days": present_days,
            "half_days": half,
            "absent_days": absent,
            "leave_days": leave,
        },
        "performance": {
            "tables_served_count": tables_served_count,
            "orders_served_count": orders_served_count,
            "active_claimed_tables_count": active_claimed_tables_count,
        },
        "payroll_entries": payroll_entries,
    }))))
}

pub async fn update_my_profile(
    State(pool): State<PgPool>,
    tenant: TenantContext,
    Json(payload): Json<UpdateMyProfilePayload>,
) -> Result<impl IntoResponse, AppError> {
    let phone = payload.phone.trim();
    if phone.is_empty() {
        return Err(AppError::BadRequest("Phone number is required".into()));
    }

    let member = resolve_caller_staff(&pool, &tenant).await?;
    let updated = sqlx::query_as::<_, StaffMember>(
        r#"
        UPDATE staff_members
        SET phone = $1, updated_at = NOW()
        WHERE id = $2 AND restaurant_id = $3
        RETURNING id, restaurant_id, auth_user_id, name, role, email, phone, is_active,
                  is_on_duty, shift, assigned_section, login_id, monthly_salary_paise,
                  payroll_cycle_start_day, permissions, created_at, updated_at
        "#,
    )
    .bind(phone)
    .bind(member.id)
    .bind(tenant.restaurant_id)
    .fetch_one(&pool)
    .await?;

    Ok(Json(ApiResponse::success(staff_profile_json(&updated))))
}

pub async fn update_my_password(
    State(pool): State<PgPool>,
    tenant: TenantContext,
    Json(payload): Json<UpdateMyPasswordPayload>,
) -> Result<impl IntoResponse, AppError> {
    let new_password = payload.new_password.trim();
    if new_password.chars().count() < 6 {
        return Err(AppError::BadRequest(
            "New password must be at least 6 characters".into(),
        ));
    }

    let member = resolve_caller_staff(&pool, &tenant).await?;
    let current_hash: Option<String> = sqlx::query_scalar(
        "SELECT pin_hash FROM staff_members WHERE id = $1 AND restaurant_id = $2",
    )
    .bind(member.id)
    .bind(tenant.restaurant_id)
    .fetch_optional(&pool)
    .await?
    .flatten();

    let Some(hash) = current_hash else {
        return Err(AppError::Unauthorized(
            "Current password is incorrect".into(),
        ));
    };
    if !crate::routes::auth_routes::verify_password(&hash, &payload.current_password) {
        return Err(AppError::Unauthorized(
            "Current password is incorrect".into(),
        ));
    }

    let new_hash =
        crate::routes::auth_routes::hash_password(new_password).map_err(AppError::Internal)?;
    sqlx::query(
        "UPDATE staff_members SET pin_hash = $1, updated_at = NOW() WHERE id = $2 AND restaurant_id = $3",
    )
    .bind(new_hash)
    .bind(member.id)
    .bind(tenant.restaurant_id)
    .execute(&pool)
    .await?;

    Ok(Json(ApiResponse::success(json!({ "updated": true }))))
}
