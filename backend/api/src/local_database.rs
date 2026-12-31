use serde::{Deserialize, Serialize};
use sqlx::sqlite::{SqliteConnectOptions, SqliteJournalMode, SqlitePoolOptions, SqliteSynchronous};
use sqlx::SqlitePool;
use std::{
    ffi::OsStr,
    path::{Component, Path, PathBuf},
    time::Duration,
};

pub const DEFAULT_RETENTION_COUNT: usize = 7;
pub const DEFAULT_MAX_TOTAL_MB: u64 = 512;
const BACKUP_CONFIG_FILE: &str = "backup_config.json";
const KDS_CONFIG_FILE: &str = "kds_config.json";
const BACKUP_PREFIX: &str = "restaurant-backup-";
const RESTORE_STAGE_FILE: &str = "restaurant.sqlite3.restore";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct BackupConfig {
    pub destination_dir: Option<String>,
    pub retention_count: usize,
    pub max_total_mb: u64,
    pub auto_backup_enabled: bool,
    pub last_backup_at: Option<String>,
    pub last_backup_size_bytes: Option<u64>,
    pub last_backup_status: Option<String>,
    pub last_backup_error: Option<String>,
}

impl Default for BackupConfig {
    fn default() -> Self {
        Self {
            destination_dir: None,
            retention_count: DEFAULT_RETENTION_COUNT,
            max_total_mb: DEFAULT_MAX_TOTAL_MB,
            auto_backup_enabled: true,
            last_backup_at: None,
            last_backup_size_bytes: None,
            last_backup_status: None,
            last_backup_error: None,
        }
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct KdsLanConfig {
    pub lan_kds_enabled: bool,
}

pub fn load_kds_config(data_dir: &Path) -> KdsLanConfig {
    let path = data_dir.join(KDS_CONFIG_FILE);
    std::fs::read(path)
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default()
}

pub fn save_kds_config(data_dir: &Path, config: &KdsLanConfig) -> Result<(), std::io::Error> {
    std::fs::create_dir_all(data_dir)?;
    let bytes = serde_json::to_vec_pretty(config)
        .map_err(|e| std::io::Error::new(std::io::ErrorKind::InvalidData, e))?;
    std::fs::write(data_dir.join(KDS_CONFIG_FILE), bytes)
}

#[derive(Debug, Clone, Serialize)]
pub struct BackupEntry {
    pub name: String,
    pub path: String,
    pub size_bytes: u64,
    pub created_at: String,
    pub reason: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct BackupCreated {
    pub name: String,
    pub path: String,
    pub size_bytes: u64,
    pub created_at: String,
    pub reason: String,
    pub integrity_ok: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct RestoreResult {
    pub staged: bool,
    pub restart_required: bool,
    pub safety_backup: Option<String>,
}

pub enum RestoreSource<'a> {
    Name(&'a str),
    Bytes(&'a [u8]),
}

#[derive(Debug, thiserror::Error)]
pub enum BackupError {
    #[error("{0}")]
    InvalidInput(String),
    #[error("Backup not found: {0}")]
    NotFound(String),
    #[error("Database error: {0}")]
    Database(#[from] sqlx::Error),
    #[error("IO error: {0}")]
    Io(#[from] std::io::Error),
    #[error("Serialization error: {0}")]
    Json(#[from] serde_json::Error),
}

pub fn load_config(data_dir: &Path) -> BackupConfig {
    let path = data_dir.join(BACKUP_CONFIG_FILE);
    let Ok(bytes) = std::fs::read(path) else {
        return BackupConfig::default();
    };
    let mut cfg: BackupConfig = serde_json::from_slice(&bytes).unwrap_or_default();
    if cfg.retention_count == 0 {
        cfg.retention_count = DEFAULT_RETENTION_COUNT;
    }
    if cfg.max_total_mb == 0 {
        cfg.max_total_mb = DEFAULT_MAX_TOTAL_MB;
    }
    cfg
}

pub fn save_config(data_dir: &Path, config: &BackupConfig) -> Result<(), BackupError> {
    std::fs::create_dir_all(data_dir)?;
    let bytes = serde_json::to_vec_pretty(config)?;
    std::fs::write(data_dir.join(BACKUP_CONFIG_FILE), bytes)?;
    Ok(())
}

pub fn validate_destination_dir(
    data_dir: &Path,
    raw: Option<&str>,
) -> Result<Option<String>, BackupError> {
    let Some(trimmed) = raw.map(str::trim).filter(|s| !s.is_empty()) else {
        return Ok(None);
    };
    if trimmed.contains('\0') {
        return Err(BackupError::InvalidInput(
            "Destination path contains invalid characters".into(),
        ));
    }
    let candidate = Path::new(trimmed);
    for component in candidate.components() {
        if matches!(component, Component::ParentDir) {
            return Err(BackupError::InvalidInput(
                "Destination path cannot contain '..'".into(),
            ));
        }
    }
    let resolved = if candidate.is_absolute() {
        candidate.to_path_buf()
    } else {
        data_dir.join(candidate)
    };
    std::fs::create_dir_all(&resolved)?;
    Ok(Some(trimmed.to_string()))
}

pub fn resolve_backup_dir(data_dir: &Path, config: &BackupConfig) -> Result<PathBuf, BackupError> {
    let Some(ref dest) = config.destination_dir else {
        return Ok(data_dir.join("backups"));
    };
    let candidate = Path::new(dest);
    for component in candidate.components() {
        if matches!(component, Component::ParentDir) {
            return Err(BackupError::InvalidInput(
                "Configured destination path cannot contain '..'".into(),
            ));
        }
    }
    Ok(if candidate.is_absolute() {
        candidate.to_path_buf()
    } else {
        data_dir.join(candidate)
    })
}

fn is_backup_extension(name: &str) -> bool {
    name.ends_with(".sqlite3") || name.ends_with(".sqlite3.gz")
}

pub fn validate_backup_filename(name: &str) -> Result<(), BackupError> {
    if name.is_empty()
        || name.contains('/')
        || name.contains('\\')
        || name.contains("..")
        || name.contains('\0')
        || !is_backup_extension(name)
        || Path::new(name).file_name() != Some(OsStr::new(name))
    {
        return Err(BackupError::InvalidInput("Invalid backup filename".into()));
    }
    Ok(())
}

pub fn resolve_backup_file(data_dir: &Path, name: &str) -> Result<PathBuf, BackupError> {
    validate_backup_filename(name)?;
    let config = load_config(data_dir);
    let backup_dir = resolve_backup_dir(data_dir, &config)?;
    let path = backup_dir.join(name);
    if path.parent() != Some(backup_dir.as_path()) {
        return Err(BackupError::InvalidInput("Invalid backup filename".into()));
    }
    if !path.is_file() {
        return Err(BackupError::NotFound(name.to_string()));
    }
    Ok(path)
}

fn is_gzip_file(path: &Path) -> Result<bool, BackupError> {
    let mut file = std::fs::File::open(path)?;
    let mut magic = [0u8; 2];
    if std::io::Read::read_exact(&mut file, &mut magic).is_err() {
        return Ok(false);
    }
    Ok(magic == [0x1f, 0x8b])
}

fn decompress_gzip_to_file(src: &Path, dst: &Path) -> Result<(), BackupError> {
    let input = std::fs::File::open(src)?;
    let mut decoder = flate2::read::GzDecoder::new(input);
    let mut output = std::fs::File::create(dst)?;
    std::io::copy(&mut decoder, &mut output)?;
    std::io::Write::flush(&mut output)?;
    Ok(())
}

fn compress_file_to_gzip(src: &Path, dst: &Path) -> Result<(), BackupError> {
    let mut input = std::fs::File::open(src)?;
    let output = std::fs::File::create(dst)?;
    let mut encoder = flate2::write::GzEncoder::new(output, flate2::Compression::default());
    std::io::copy(&mut input, &mut encoder)?;
    encoder.finish()?;
    Ok(())
}

async fn verify_sqlite_file(path: &Path) -> Result<(), BackupError> {
    let meta = std::fs::metadata(path).map_err(|_| {
        BackupError::InvalidInput(format!("Backup file not found: {}", path.display()))
    })?;
    if meta.len() < 100 {
        return Err(BackupError::InvalidInput(
            "Backup file is empty or truncated".into(),
        ));
    }
    let mut file = std::fs::File::open(path)?;
    let mut header = [0u8; 16];
    std::io::Read::read_exact(&mut file, &mut header)
        .map_err(|_| BackupError::InvalidInput("Backup file is empty or truncated".into()))?;
    if &header != b"SQLite format 3\0" {
        return Err(BackupError::InvalidInput(
            "File is not a valid SQLite database".into(),
        ));
    }

    let options = SqliteConnectOptions::new()
        .filename(path)
        .read_only(true)
        .busy_timeout(Duration::from_secs(5));
    let pool = SqlitePoolOptions::new()
        .max_connections(1)
        .connect_with(options)
        .await?;

    let check_res: Result<(), BackupError> = async {
        let integrity: String = sqlx::query_scalar("PRAGMA integrity_check")
            .fetch_one(&pool)
            .await?;
        if !integrity.eq_ignore_ascii_case("ok") {
            return Err(BackupError::InvalidInput(format!(
                "SQLite integrity check failed: {integrity}"
            )));
        }
        let table_count: i64 = sqlx::query_scalar(
            "SELECT count(*) FROM sqlite_master WHERE type='table' AND name IN ('users', 'orders')",
        )
        .fetch_one(&pool)
        .await?;
        if table_count < 2 {
            return Err(BackupError::InvalidInput(
                "Backup database is missing required tables (users, orders)".into(),
            ));
        }
        Ok(())
    }
    .await;

    pool.close().await;
    check_res
}

pub async fn verify_backup(path: &Path) -> Result<(), BackupError> {
    let meta = std::fs::metadata(path).map_err(|_| {
        BackupError::InvalidInput(format!("Backup file not found: {}", path.display()))
    })?;
    if meta.len() < 18 {
        return Err(BackupError::InvalidInput(
            "Backup file is empty or truncated".into(),
        ));
    }
    if is_gzip_file(path)? {
        let tmp = path.with_extension(format!(
            "verify.{}.sqlite3.tmp",
            uuid::Uuid::new_v4().simple()
        ));
        let res = match decompress_gzip_to_file(path, &tmp) {
            Ok(()) => verify_sqlite_file(&tmp).await,
            Err(err) => Err(BackupError::InvalidInput(format!(
                "Corrupt gzip backup archive: {err}"
            ))),
        };
        let _ = std::fs::remove_file(&tmp);
        return res;
    }
    verify_sqlite_file(path).await
}

fn sanitize_reason(reason: &str) -> String {
    let cleaned: String = reason
        .trim()
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                c.to_ascii_lowercase()
            } else {
                '-'
            }
        })
        .collect();
    let trimmed = cleaned.trim_matches('-');
    if trimmed.is_empty() {
        "manual".to_string()
    } else {
        trimmed.chars().take(32).collect()
    }
}

fn prune_backups(
    backup_dir: &Path,
    retention_count: usize,
    max_total_bytes: u64,
) -> Result<(), BackupError> {
    let keep = retention_count.max(1);
    let mut files: Vec<(String, PathBuf, u64)> = std::fs::read_dir(backup_dir)?
        .filter_map(|entry| entry.ok())
        .filter_map(|entry| {
            let path = entry.path();
            if !path.is_file() {
                return None;
            }
            let name = entry.file_name().to_string_lossy().to_string();
            if name.starts_with(BACKUP_PREFIX) && is_backup_extension(&name) {
                let size = entry.metadata().map(|m| m.len()).unwrap_or(0);
                Some((name, path, size))
            } else {
                None
            }
        })
        .collect();

    // Filenames begin with YYYYMMDD-HHMMSS-mmm so descending lexicographical order is newest-first.
    files.sort_by(|a, b| b.0.cmp(&a.0));
    let mut kept_bytes: u64 = 0;
    for (idx, (_, path, size)) in files.into_iter().enumerate() {
        let over_count = idx >= keep;
        let over_budget =
            idx >= 1 && max_total_bytes > 0 && kept_bytes.saturating_add(size) > max_total_bytes;
        if over_count || over_budget {
            let _ = std::fs::remove_file(path);
        } else {
            kept_bytes = kept_bytes.saturating_add(size);
        }
    }
    Ok(())
}

pub fn should_run_daily_backup(config: &BackupConfig) -> bool {
    if !config.auto_backup_enabled {
        return false;
    }
    let Some(ref last) = config.last_backup_at else {
        return true;
    };
    let Ok(parsed) = chrono::DateTime::parse_from_rfc3339(last) else {
        return true;
    };
    let age = chrono::Utc::now().signed_duration_since(parsed.with_timezone(&chrono::Utc));
    age >= chrono::Duration::hours(23)
}

pub async fn create_backup(
    pool: &SqlitePool,
    data_dir: &Path,
    reason: &str,
) -> Result<BackupCreated, BackupError> {
    let mut config = load_config(data_dir);
    let backup_dir = resolve_backup_dir(data_dir, &config)?;
    std::fs::create_dir_all(&backup_dir)?;

    let now = chrono::Utc::now();
    let safe_reason = sanitize_reason(reason);
    let mut filename = format!(
        "{BACKUP_PREFIX}{}-{safe_reason}.sqlite3.gz",
        now.format("%Y%m%d-%H%M%S-%3f")
    );
    let mut dest = backup_dir.join(&filename);
    if dest.exists() {
        let short = &uuid::Uuid::new_v4().simple().to_string()[..6];
        filename = format!(
            "{BACKUP_PREFIX}{}-{short}-{safe_reason}.sqlite3.gz",
            now.format("%Y%m%d-%H%M%S-%3f")
        );
        dest = backup_dir.join(&filename);
    }

    let tmp_sqlite = backup_dir.join(format!(
        ".vacuum-{}.sqlite3.tmp",
        uuid::Uuid::new_v4().simple()
    ));

    let vacuum_result = sqlx::query("VACUUM INTO ?")
        .bind(tmp_sqlite.to_string_lossy().as_ref())
        .execute(pool)
        .await;

    if let Err(err) = vacuum_result {
        let _ = std::fs::remove_file(&tmp_sqlite);
        config.last_backup_status = Some("error".into());
        config.last_backup_error = Some(err.to_string());
        let _ = save_config(data_dir, &config);
        return Err(err.into());
    }

    if let Err(err) = verify_sqlite_file(&tmp_sqlite).await {
        let _ = std::fs::remove_file(&tmp_sqlite);
        config.last_backup_status = Some("error".into());
        config.last_backup_error = Some(err.to_string());
        let _ = save_config(data_dir, &config);
        return Err(err);
    }

    let compress_res = compress_file_to_gzip(&tmp_sqlite, &dest);
    let _ = std::fs::remove_file(&tmp_sqlite);
    if let Err(err) = compress_res {
        let _ = std::fs::remove_file(&dest);
        config.last_backup_status = Some("error".into());
        config.last_backup_error = Some(err.to_string());
        let _ = save_config(data_dir, &config);
        return Err(err);
    }

    let size_bytes = std::fs::metadata(&dest)?.len();
    let created_at = now.to_rfc3339();
    config.last_backup_at = Some(created_at.clone());
    config.last_backup_size_bytes = Some(size_bytes);
    config.last_backup_status = Some("ok".into());
    config.last_backup_error = None;
    save_config(data_dir, &config)?;

    let max_bytes = config.max_total_mb.saturating_mul(1024 * 1024);
    prune_backups(&backup_dir, config.retention_count, max_bytes)?;

    Ok(BackupCreated {
        name: filename,
        path: dest.to_string_lossy().to_string(),
        size_bytes,
        created_at,
        reason: safe_reason,
        integrity_ok: true,
    })
}

pub fn list_backups(
    data_dir: &Path,
) -> Result<(BackupConfig, PathBuf, Vec<BackupEntry>), BackupError> {
    let config = load_config(data_dir);
    let backup_dir = resolve_backup_dir(data_dir, &config)?;
    let mut entries = Vec::new();
    if backup_dir.exists() {
        for entry in std::fs::read_dir(&backup_dir)?.flatten() {
            let path = entry.path();
            if !path.is_file() {
                continue;
            }
            let name = entry.file_name().to_string_lossy().to_string();
            if !name.starts_with(BACKUP_PREFIX) || !is_backup_extension(&name) {
                continue;
            }
            let meta = entry.metadata()?;
            let created_at = meta
                .modified()
                .ok()
                .map(|t| chrono::DateTime::<chrono::Utc>::from(t).to_rfc3339())
                .unwrap_or_default();
            let stem = name
                .trim_start_matches(BACKUP_PREFIX)
                .trim_end_matches(".sqlite3.gz")
                .trim_end_matches(".sqlite3");
            // Format: YYYYMMDD-HHMMSS-mmm-<reason>
            let reason = stem.splitn(4, '-').nth(3).unwrap_or("backup").to_string();
            entries.push(BackupEntry {
                name,
                path: path.to_string_lossy().to_string(),
                size_bytes: meta.len(),
                created_at,
                reason,
            });
        }
    }
    entries.sort_by(|a, b| b.name.cmp(&a.name));
    Ok((config, backup_dir, entries))
}

pub async fn restore_backup(
    data_dir: &Path,
    source: RestoreSource<'_>,
) -> Result<RestoreResult, BackupError> {
    std::fs::create_dir_all(data_dir)?;
    let mut temp_file: Option<PathBuf> = None;

    let source_path = match source {
        RestoreSource::Name(name) => resolve_backup_file(data_dir, name)?,
        RestoreSource::Bytes(bytes) => {
            let tmp = data_dir.join(format!(
                "{RESTORE_STAGE_FILE}.{}.tmp",
                uuid::Uuid::new_v4().simple()
            ));
            std::fs::write(&tmp, bytes)?;
            temp_file = Some(tmp.clone());
            tmp
        }
    };

    if let Err(err) = verify_backup(&source_path).await {
        if let Some(tmp) = temp_file {
            let _ = std::fs::remove_file(tmp);
        }
        return Err(err);
    }

    let db_path = data_dir.join("restaurant.sqlite3");
    let safety_backup = if db_path.exists()
        && std::fs::metadata(&db_path)
            .map(|m| m.len() > 0)
            .unwrap_or(false)
    {
        let options = SqliteConnectOptions::new()
            .filename(&db_path)
            .read_only(true)
            .busy_timeout(Duration::from_secs(5));
        let safety_pool = SqlitePoolOptions::new()
            .max_connections(1)
            .connect_with(options)
            .await?;
        let created = create_backup(&safety_pool, data_dir, "pre-restore").await;
        safety_pool.close().await;
        Some(created?.name)
    } else {
        None
    };

    let stage_path = data_dir.join(RESTORE_STAGE_FILE);
    if is_gzip_file(&source_path)? {
        decompress_gzip_to_file(&source_path, &stage_path)?;
        if let Some(tmp) = temp_file {
            let _ = std::fs::remove_file(tmp);
        }
    } else if let Some(tmp) = temp_file {
        if stage_path.exists() {
            let _ = std::fs::remove_file(&stage_path);
        }
        std::fs::rename(tmp, &stage_path)?;
    } else {
        std::fs::copy(&source_path, &stage_path)?;
    }

    Ok(RestoreResult {
        staged: true,
        restart_required: true,
        safety_backup,
    })
}

async fn apply_pending_restore(
    directory: &Path,
) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
    let stage_path = directory.join(RESTORE_STAGE_FILE);
    if !stage_path.exists() {
        return Ok(());
    }
    verify_backup(&stage_path).await?;
    let db_path = directory.join("restaurant.sqlite3");
    for suffix in ["-wal", "-shm"] {
        let sidecar = directory.join(format!("restaurant.sqlite3{suffix}"));
        if sidecar.exists() {
            let _ = tokio::fs::remove_file(&sidecar).await;
        }
    }
    if db_path.exists() {
        tokio::fs::remove_file(&db_path).await?;
    }
    tokio::fs::rename(&stage_path, &db_path).await?;
    Ok(())
}

/// Open the till database under the caller's application data directory.
pub async fn open(
    directory: &Path,
) -> Result<SqlitePool, Box<dyn std::error::Error + Send + Sync>> {
    tokio::fs::create_dir_all(directory).await?;
    apply_pending_restore(directory).await?;

    let db_path = directory.join("restaurant.sqlite3");
    let exists_non_empty = db_path.exists()
        && std::fs::metadata(&db_path)
            .map(|m| m.len() > 0)
            .unwrap_or(false);

    let options = SqliteConnectOptions::new()
        .filename(&db_path)
        .create_if_missing(true)
        .foreign_keys(true)
        .journal_mode(SqliteJournalMode::Wal)
        .synchronous(SqliteSynchronous::Full)
        .busy_timeout(Duration::from_secs(5));
    let pool = SqlitePoolOptions::new()
        .max_connections(4)
        .connect_with(options)
        .await?;

    let migrator = sqlx::migrate!("./migrations_sqlite");
    if exists_non_empty {
        let applied: i64 = sqlx::query_scalar(
            "SELECT CASE WHEN EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='_sqlx_migrations') THEN (SELECT count(*) FROM _sqlx_migrations WHERE success=1) ELSE 0 END",
        )
        .fetch_one(&pool)
        .await
        .unwrap_or(0);
        if (applied as usize) < migrator.iter().count() {
            if let Err(err) = create_backup(&pool, directory, "pre-migration").await {
                tracing::warn!("Pre-migration backup failed: {}", err);
            }
        }
    }

    migrator.run(&pool).await?;
    Ok(pool)
}

fn load_or_create_session_secret(directory: &Path) -> String {
    if let Ok(env_secret) = std::env::var("POS_SESSION_SECRET") {
        let trimmed = env_secret.trim();
        if trimmed.len() >= 32 {
            return trimmed.to_string();
        }
    }
    let secret_path = directory.join("session.secret");
    if let Ok(existing) = std::fs::read_to_string(&secret_path) {
        let trimmed = existing.trim();
        if trimmed.len() >= 32 {
            return trimmed.to_string();
        }
    }
    let generated = format!(
        "{}{}",
        uuid::Uuid::new_v4().simple(),
        uuid::Uuid::new_v4().simple()
    );
    let _ = std::fs::write(&secret_path, &generated);
    generated
}

/// Serve the SQLite-backed desktop endpoints on the till's loopback interface.
fn detect_lan_ipv4() -> Option<String> {
    let sock = std::net::UdpSocket::bind("0.0.0.0:0").ok()?;
    sock.connect("192.168.1.1:80").ok()?;
    let addr = sock.local_addr().ok()?;
    Some(addr.ip().to_string())
}

fn resolve_web_dist_dir() -> Option<PathBuf> {
    if let Ok(custom) = std::env::var("HOTEL_CRM_WEB_DIR") {
        let p = PathBuf::from(custom);
        if p.join("index.html").is_file() {
            return Some(p);
        }
    }
    for rel in [
        "frontend/restaurant-web/dist/restaurant-web/browser",
        "../frontend/restaurant-web/dist/restaurant-web/browser",
        "../../frontend/restaurant-web/dist/restaurant-web/browser",
    ] {
        let p = PathBuf::from(rel);
        if p.join("index.html").is_file() {
            return Some(p);
        }
    }
    None
}

fn mime_for_path(path: &Path) -> &'static str {
    match path.extension().and_then(|e| e.to_str()).unwrap_or("") {
        "html" => "text/html; charset=utf-8",
        "js" | "mjs" => "application/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" | "webmanifest" => "application/json; charset=utf-8",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "ico" => "image/x-icon",
        "woff2" => "font/woff2",
        "woff" => "font/woff",
        "mp3" => "audio/mpeg",
        "wav" => "audio/wav",
        _ => "application/octet-stream",
    }
}

pub async fn serve(
    directory: &Path,
    shutdown: tokio::sync::oneshot::Receiver<()>,
) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
    use axum::{
        extract::{ConnectInfo, State},
        http::StatusCode,
        routing::{get, post},
        Json, Router,
    };
    use std::net::SocketAddr;
    use std::sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    };

    async fn health(State(pool): State<SqlitePool>) -> Result<Json<serde_json::Value>, StatusCode> {
        sqlx::query("SELECT 1")
            .execute(&pool)
            .await
            .map_err(|_| StatusCode::SERVICE_UNAVAILABLE)?;
        Ok(Json(serde_json::json!({"status":"ok","database":"sqlite"})))
    }

    let pool = open(directory).await?;
    let worker_pool = pool.clone();
    let backup_pool = pool.clone();
    let wa_pool = pool.clone();
    let backup_dir = directory.to_path_buf();
    let session_secret = load_or_create_session_secret(directory);
    let staff_state = crate::sqlite_staff::StaffState {
        pool: pool.clone(),
        secret: session_secret.clone(),
    };

    let kds_enabled = Arc::new(AtomicBool::new(load_kds_config(directory).lan_kds_enabled));
    let kds_flag_info = kds_enabled.clone();
    let kds_flag_save = kds_enabled.clone();
    let kds_flag_fallback = kds_enabled.clone();
    let kds_dir = directory.to_path_buf();
    let lan_auth_state = staff_state.clone();
    let kds_auth_state = staff_state.clone();

    let lan_info = move |headers: axum::http::HeaderMap| {
        let enabled = kds_flag_info.load(Ordering::Relaxed);
        let auth_state = lan_auth_state.clone();
        async move {
            crate::sqlite_staff::authorize(&auth_state, &headers, &["ADMIN", "MANAGER"], None)
                .await?;
            let ip = detect_lan_ipv4().unwrap_or_else(|| "127.0.0.1".to_string());
            Ok::<_, crate::error::AppError>(Json(serde_json::json!({
                "success": true,
                "data": {
                    "lan_kds_enabled": enabled,
                    "lan_ip": ip,
                    "port": 3000,
                    "kds_url": format!("http://{ip}:3000/kds")
                }
            })))
        }
    };

    let save_kds = move |headers: axum::http::HeaderMap, Json(payload): Json<KdsLanConfig>| {
        let flag = kds_flag_save.clone();
        let dir = kds_dir.clone();
        let auth_state = kds_auth_state.clone();
        async move {
            crate::sqlite_staff::authorize(&auth_state, &headers, &["ADMIN", "MANAGER"], None)
                .await?;
            match save_kds_config(&dir, &payload) {
                Ok(()) => {
                    flag.store(payload.lan_kds_enabled, Ordering::Relaxed);
                    let ip = detect_lan_ipv4().unwrap_or_else(|| "127.0.0.1".to_string());
                    Ok(Json(serde_json::json!({
                        "success": true,
                        "data": {
                            "lan_kds_enabled": payload.lan_kds_enabled,
                            "lan_ip": ip,
                            "port": 3000,
                            "kds_url": format!("http://{ip}:3000/kds")
                        }
                    })))
                }
                Err(err) => {
                    tracing::error!("Failed to save KDS config: {err}");
                    Err(crate::error::AppError::Internal(
                        "Failed to save KDS configuration".to_string(),
                    ))
                }
            }
        }
    };

    let lan_fallback = move |ConnectInfo(addr): ConnectInfo<SocketAddr>,
                             method: axum::http::Method,
                             uri: axum::http::Uri| {
        let flag = kds_flag_fallback.clone();
        async move {
            use axum::response::IntoResponse;
            let path = uri.path();
            if path.starts_with("/api/") || method != axum::http::Method::GET {
                return (
                    StatusCode::SERVICE_UNAVAILABLE,
                    Json(serde_json::json!({
                        "error": {"message": "This operation is not available on the SQLite backend yet."}
                    })),
                )
                    .into_response();
            }
            if !addr.ip().is_loopback() && !flag.load(Ordering::Relaxed) {
                return (
                    StatusCode::FORBIDDEN,
                    "LAN Kitchen Display is disabled in Settings on the Primary Till.",
                )
                    .into_response();
            }
            let Some(root) = resolve_web_dist_dir() else {
                return (
                    StatusCode::NOT_FOUND,
                    "KDS web bundle not found. Run `npm run build:desktop` first.",
                )
                    .into_response();
            };
            let rel = path.trim_start_matches('/');
            let candidate = if rel.is_empty() {
                root.join("index.html")
            } else {
                let mut safe = root.clone();
                for seg in rel.split('/') {
                    if seg.is_empty() || seg == "." || seg == ".." || seg.contains('\\') {
                        return StatusCode::BAD_REQUEST.into_response();
                    }
                    safe.push(seg);
                }
                if safe.is_file() {
                    safe
                } else {
                    root.join("index.html")
                }
            };
            match tokio::fs::read(&candidate).await {
                Ok(bytes) => {
                    let ctype = mime_for_path(&candidate);
                    ([(axum::http::header::CONTENT_TYPE, ctype)], bytes).into_response()
                }
                Err(_) => StatusCode::NOT_FOUND.into_response(),
            }
        }
    };

    let staff = crate::sqlite_staff::routes_with_secret(pool.clone(), session_secret);
    let router = Router::new()
        .route("/api/v1/health", get(health))
        .route("/health", get(health))
        .route("/health/live", get(crate::routes::health::liveness))
        .route("/health/ready", get(health))
        .route("/api/v1/health/live", get(crate::routes::health::liveness))
        .route("/api/v1/health/ready", get(health))
        .route("/api/v1/system/lan-info", get(lan_info))
        .route("/api/v1/system/kds-config", post(save_kds))
        .fallback(lan_fallback)
        .with_state(pool)
        .merge(staff)
        .layer(
            tower_http::cors::CorsLayer::new()
                .allow_origin(
                    [
                        "http://localhost:4200",
                        "http://127.0.0.1:4200",
                        "http://tauri.localhost",
                        "https://tauri.localhost",
                        "tauri://localhost",
                    ]
                    .map(|s| s.parse::<axum::http::HeaderValue>().unwrap()),
                )
                .allow_methods(tower_http::cors::Any)
                .allow_headers(tower_http::cors::Any),
        );
    let listener = tokio::net::TcpListener::bind("0.0.0.0:3000").await?;
    let worker = match (
        std::env::var("DEVICE_SYNC_URL"),
        std::env::var("DEVICE_SYNC_TOKEN"),
    ) {
        (Ok(url), Ok(token)) => Some(tokio::spawn(crate::sync::sqlite::run(
            worker_pool,
            crate::sync::device::DeviceClient::new(&url, token)?,
        ))),
        _ => None,
    };
    let daily_backup = tokio::spawn(async move {
        let mut interval = tokio::time::interval(Duration::from_secs(24 * 60 * 60));
        interval.tick().await;
        loop {
            interval.tick().await;
            let cfg = load_config(&backup_dir);
            if should_run_daily_backup(&cfg) {
                if let Err(err) = create_backup(&backup_pool, &backup_dir, "daily").await {
                    tracing::warn!("Scheduled daily backup failed: {}", err);
                }
            }
        }
    });
    let wa_worker = tokio::spawn(crate::services::WhatsAppService::run_outbox_worker(wa_pool));
    let result = axum::serve(
        listener,
        router.into_make_service_with_connect_info::<SocketAddr>(),
    )
    .with_graceful_shutdown(async {
        let _ = shutdown.await;
    })
    .await;
    if let Some(task) = worker {
        task.abort();
    }
    wa_worker.abort();
    daily_backup.abort();
    result?;
    Ok(())
}

#[cfg(test)]
pub(crate) async fn remove_test_database(directory: &Path) {
    // WAL mode may leave sidecar files alongside the database. On Windows the
    // SQLite workers can briefly hold those files after the pool closes.
    for attempt in 1..=20 {
        match std::fs::remove_dir_all(directory) {
            Ok(()) => return,
            Err(err) if err.kind() == std::io::ErrorKind::NotFound && !directory.exists() => return,
            Err(err)
                if attempt < 20
                    && (err.kind() == std::io::ErrorKind::DirectoryNotEmpty
                        || (cfg!(windows) && matches!(err.raw_os_error(), Some(5 | 32 | 33)))) =>
            {
                tokio::time::sleep(Duration::from_millis(50)).await;
            }
            Err(err) => panic!("Cannot remove test database {}: {err}", directory.display()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn reopening_preserves_restaurant_and_migration_history() {
        let directory =
            std::env::temp_dir().join(format!("restaurant-db-{}", uuid::Uuid::new_v4()));
        let pool = open(&directory).await.unwrap();
        sqlx::query("INSERT INTO restaurants (id, slug, name) VALUES ('r', 'r', 'Test')")
            .execute(&pool)
            .await
            .unwrap();
        pool.close().await;
        let pool = open(&directory).await.unwrap();
        let name: String = sqlx::query_scalar("SELECT name FROM restaurants WHERE id='r'")
            .fetch_one(&pool)
            .await
            .unwrap();
        assert_eq!(name, "Test");
        assert_eq!(
            sqlx::query_scalar::<_, i64>("PRAGMA foreign_keys")
                .fetch_one(&pool)
                .await
                .unwrap(),
            1
        );
        pool.close().await;
        remove_test_database(&directory).await;
    }

    #[tokio::test]
    async fn create_backup_and_verify_integrity_succeeds() {
        let directory =
            std::env::temp_dir().join(format!("restaurant-backup-{}", uuid::Uuid::new_v4()));
        let pool = open(&directory).await.unwrap();
        sqlx::query("INSERT INTO restaurants (id, slug, name) VALUES ('r1', 'r1', 'Backup Cafe')")
            .execute(&pool)
            .await
            .unwrap();

        let created = create_backup(&pool, &directory, "manual").await.unwrap();
        assert!(created.integrity_ok);
        assert!(created.size_bytes > 0);
        assert!(Path::new(&created.path).exists());

        verify_backup(Path::new(&created.path)).await.unwrap();

        let (cfg, _, list) = list_backups(&directory).unwrap();
        assert_eq!(cfg.last_backup_status.as_deref(), Some("ok"));
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].name, created.name);

        pool.close().await;
        remove_test_database(&directory).await;
    }

    #[tokio::test]
    async fn verify_backup_rejects_corrupt_or_incomplete_files() {
        let directory =
            std::env::temp_dir().join(format!("restaurant-corrupt-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&directory).unwrap();
        let bad_file = directory.join("bad.sqlite3");
        std::fs::write(&bad_file, vec![0u8; 512]).unwrap();
        assert!(verify_backup(&bad_file).await.is_err());

        // Valid SQLite DB missing users/orders tables
        let empty_db = directory.join("empty.sqlite3");
        let opts = SqliteConnectOptions::new()
            .filename(&empty_db)
            .create_if_missing(true);
        let p = SqlitePoolOptions::new()
            .max_connections(1)
            .connect_with(opts)
            .await
            .unwrap();
        sqlx::query("CREATE TABLE dummy (id INT)")
            .execute(&p)
            .await
            .unwrap();
        p.close().await;
        assert!(verify_backup(&empty_db).await.is_err());

        remove_test_database(&directory).await;
    }

    #[tokio::test]
    async fn retention_pruning_keeps_configured_count() {
        let directory =
            std::env::temp_dir().join(format!("restaurant-prune-{}", uuid::Uuid::new_v4()));
        let pool = open(&directory).await.unwrap();
        let mut cfg = load_config(&directory);
        cfg.retention_count = 3;
        save_config(&directory, &cfg).unwrap();

        for i in 0..5 {
            create_backup(&pool, &directory, &format!("manual-{i}"))
                .await
                .unwrap();
            tokio::time::sleep(Duration::from_millis(5)).await;
        }

        let (_, _, list) = list_backups(&directory).unwrap();
        assert_eq!(list.len(), 3);

        // Enforce disk budget cap (keep at least 1 newest even if cap is tiny)
        let backup_dir = resolve_backup_dir(&directory, &cfg).unwrap();
        prune_backups(&backup_dir, 10, 1).unwrap();
        let (_, _, after_budget) = list_backups(&directory).unwrap();
        assert_eq!(after_budget.len(), 1);

        // Daily backup skips when a recent backup already ran
        let latest_cfg = load_config(&directory);
        assert!(!should_run_daily_backup(&latest_cfg));

        pool.close().await;
        remove_test_database(&directory).await;
    }

    #[tokio::test]
    async fn path_traversal_is_rejected_on_filename_and_destination() {
        let directory =
            std::env::temp_dir().join(format!("restaurant-trav-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&directory).unwrap();

        assert!(validate_backup_filename("../evil.sqlite3").is_err());
        assert!(validate_backup_filename("sub/evil.sqlite3").is_err());
        assert!(validate_backup_filename("sub\\evil.sqlite3").is_err());
        assert!(validate_backup_filename("evil.txt").is_err());
        assert!(validate_destination_dir(&directory, Some("../escape")).is_err());
        assert!(validate_destination_dir(&directory, Some("custom_backups")).is_ok());

        remove_test_database(&directory).await;
    }

    #[tokio::test]
    async fn restore_stages_and_applies_on_open() {
        let directory =
            std::env::temp_dir().join(format!("restaurant-restore-{}", uuid::Uuid::new_v4()));
        let pool = open(&directory).await.unwrap();
        sqlx::query(
            "INSERT INTO restaurants (id, slug, name) VALUES ('r1', 'r1', 'Original Name')",
        )
        .execute(&pool)
        .await
        .unwrap();
        let backup = create_backup(&pool, &directory, "snapshot").await.unwrap();

        // Mutate live DB after backup
        sqlx::query("UPDATE restaurants SET name = 'Corrupted Name' WHERE id = 'r1'")
            .execute(&pool)
            .await
            .unwrap();
        pool.close().await;

        let res = restore_backup(&directory, RestoreSource::Name(&backup.name))
            .await
            .unwrap();
        assert!(res.staged);
        assert!(res.restart_required);
        assert!(res.safety_backup.is_some());
        assert!(directory.join(RESTORE_STAGE_FILE).exists());

        // Reopening applies .restore before opening pool
        let reopened = open(&directory).await.unwrap();
        assert!(!directory.join(RESTORE_STAGE_FILE).exists());
        let name: String = sqlx::query_scalar("SELECT name FROM restaurants WHERE id = 'r1'")
            .fetch_one(&reopened)
            .await
            .unwrap();
        assert_eq!(name, "Original Name");

        reopened.close().await;
        remove_test_database(&directory).await;
    }
}
