# GuruKripa Dhaba — Premium Restaurant CRM & Digital Ordering Platform

A comprehensive, production-grade restaurant operating system built with Angular 21, Rust (Axum + SQLx), Next.js 16, and Expo React Native. The platform combines four tailored experiences powered by a unified Rust backend:

1. **Admin CRM & Desktop POS (`/admin/*`)**: High-efficiency operational hub for restaurant managers and cashiers (wrapped in Tauri 2 for Windows desktop). Features real-time KPI metrics, live **Active Waiters** & **Unpicked Orders** topbar alerts, POS keyboard shortcuts (`F2`/`F4`/`F8`/`?`), customer 360 profiles, table & QR code generation, menu management, inventory & recipes, live order queue, itemized billing with GST calculation and ESC/POS thermal receipt printing, coupon rules, reservations, loyalty points, feedback reviews, staff directory, P&L / cash drawer reports, and LAN KDS settings.
2. **Standalone LAN Kitchen Display (`/kds`)**: Dedicated 2nd-screen kitchen terminal on the same LAN (`http://<till-ip>:3000/kds`) restricted to Head Chef / Kitchen roles, with real-time SSE order updates, `Started` / `Ready` workflow, light/dark mode, and browser audio chime alerts.
3. **Waiter Mobile App (`waiter-app/`, Expo SDK 59)**: Native mobile companion for floor staff (`WAITER`, `CAPTAIN`, `STAFF`) with table claim/release, active order detail view, dish ordering, duty status toggle (guarded against off-duty with active tables/orders), attendance & performance calendar, Dynaura-style floating notifications, lock-screen alerts, haptics, and continuous attention vibration until **On My Way** / **Mark Served**.
4. **Customer-Facing Digital Ordering Web App (`customer-menu/`)**: Standalone Next.js mobile-first dining experience designed for guests scanning dining table QR codes (e.g. `/table/<token>`). Features dish browsing, dietary filters, dish customization, reactive cart tray, coupon discovery & redemption, guest identification, UPI Pay-at-Table deep link, and live order tracking.
5. **WhatsApp Bridge (`whatsapp-bridge/`)**: Local Node/Baileys sidecar on `127.0.0.1:3001` for QR pairing and outbound bill/notification messages (role-restricted to `ADMIN`, `MANAGER`, `CASHIER`, or internal backend `x-bridge-secret`).

---

## Brand Palette & Design System
Strict adherence to the 5 authoritative brand colors:
- **Crimson Ember (`#C21807`)**: Primary buttons, selected tabs, customer cart actions, brand highlights.
- **Bone White (`#F6F2EB`)**: App canvas background, customer menu background.
- **Onyx Black (`#121212`)**: Sidebar background, primary typography, high-contrast badges.
- **Gold Leaf (`#D4AF37`)**: Promotional accents, VIP tier markers, discount badges.
- **Warm Taupe (`#A39181`)**: Muted subtitles, subtle dividers, secondary metadata.

### Typography
- **Primary Display Font**: `Libre Baskerville` (Restaurant branding, major headers, hero banners)
- **Interface Font**: `Inter` (Navigation, data tables, forms, pricing, dashboard statistics)

---

## Repository Structure
```
HOTEL_CRM/
├── .github/
│   └── workflows/
│       └── ci.yml                 # GitHub Actions CI/CD (Rust clippy/test, Angular test/build, Customer Menu)
├── backend/
│   └── api/                       # Rust Axum backend (Tokio, SQLx, Postgres/SQLite, JWT, Invariants)
│       ├── migrations_cloud/      # Cloud Supabase forward migrations
│       ├── migrations_local/      # Local PostgreSQL POS migrations
│       ├── migrations_sqlite/     # Offline-first SQLite till migrations
│       ├── src/                   # Domain handlers, services, models, paise math, ESC/POS printer
│       ├── tests/                 # Integration and domain invariant tests
│       └── .env.example           # Backend environment template
├── customer-menu/                 # Next.js 16 public QR ordering app (Cloudflare Workers / OpenNext)
├── frontend/
│   └── restaurant-web/            # Angular 21 standalone Admin CRM, POS & LAN KDS frontend
├── src-tauri/                     # Tauri 2 Windows desktop wrapper & raw printer commands
├── waiter-app/                    # Expo React Native Waiter Floor mobile app (SDK 59)
├── whatsapp-bridge/               # Local Baileys WhatsApp sidecar (port 3001)
├── supabase/
│   └── schema.sql                 # Master cloud PostgreSQL schema
├── docs/                          # Architecture, audit & deployment guides
├── .env.example                   # Root environment template
├── .gitignore                     # Excludes .env, target, node_modules, dist, installers & local DBs
├── package.json                   # Root orchestrator scripts
└── README.md
```

---

## Quickstart & Local Execution

### 1. Prerequisites
- **Node.js**: v20+ and `npm`
- **Rust**: `rustc` and `cargo` (1.75+)
- **PostgreSQL / Supabase**: Local Postgres instance or Supabase project URL

### 2. Backend Setup (Rust Axum)
> **Environment Note**: `AppConfig::from_env()` loads `.env` from the current working directory first, then `backend/api/.env` (without overwriting already-set keys). Keep `PORT` and `ALLOWED_ORIGINS` consistent if both files exist, omit trailing slashes from `ALLOWED_ORIGINS`, percent-encode special characters in `DATABASE_URL` passwords (e.g., `@` → `%40`), and use `?sslmode=require` (not `?pgbouncer=true`).

```bash
cd backend/api
cp .env.example .env
# Edit .env with your DATABASE_URL and SUPABASE_JWT_SECRET (or POS_SESSION_SECRET for local mode)
cargo test
cargo run
```
Backend API will start on `http://127.0.0.1:3000` (or the configured `PORT`).

### 3. Database Migrations
For a fresh Supabase cloud project, apply `supabase/schema.sql` once, then run the migrator binary for forward migrations in `backend/api/migrations_cloud/`:
```bash
cargo run --manifest-path backend/api/Cargo.toml --bin migrate
```
For full production & offline SQLite till setup, see [docs/PRODUCTION_DEPLOYMENT_GUIDE.md](docs/PRODUCTION_DEPLOYMENT_GUIDE.md).

### 4. Frontend & Customer Menu Setup
```bash
# Admin CRM & POS (Angular 21)
cd frontend/restaurant-web
npm install
npm test -- --watch=false
npm run build
npm start

# Public QR Menu (Next.js)
cd ../../customer-menu
npm install
npm run dev
```
- **Admin CRM**: `http://localhost:4200/admin/dashboard`
- **Standalone Kitchen Display (KDS)**: `http://<till-lan-ip>:3000/kds` (enable in Admin **Settings -> Kitchen Display (LAN)**)
- **Customer Menu**: `http://localhost:3000/table/<table-token>`
- **Waiter Mobile App**: `cd waiter-app && npm install && npx expo start`

---

## Continuous Integration & Deployment (CI/CD)

GitHub Actions workflow is configured in [`.github/workflows/ci.yml`](.github/workflows/ci.yml):
- **Rust Backend**: `cargo fmt --check`, `cargo clippy -- -D warnings`, `cargo test`, `cargo build --release`.
- **Frontend**: Prettier lint check, Vitest test suite, Angular production build (`ng build`).
- **Customer Menu**: Next.js TypeScript & production build (`next build`).
- **Waiter App & WhatsApp Bridge**: `tsc --noEmit` TypeScript check and `node --check whatsapp-bridge/index.js`.
- **Database Migrations**: Automated schema check (`build_cloud_schema.py --check`) and PostgreSQL dump/restore verification.
- **Deploy**: Automatic Render deployment trigger on pushes to `main`.
