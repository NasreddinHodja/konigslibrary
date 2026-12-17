//! konigslibrary's server.
//!
//! Serves both deployments that need a backend: the desktop app's
//! "Share to LAN" sidecar, and the self-hosted server (the systemd service in
//! `deploy/`, or the Docker image). The browser-only deployment still needs no
//! server at all — that path runs the same parser compiled to wasm.

use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::Arc;

use klfs::ZipCache;
use klserver::auth::{self, proxy::TrustedProxies, Auth};
use klserver::config::Config;
use klserver::routes::{AppState, SharedState};
use klserver::{db, routes, tls};

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
  let port: u16 = std::env::var("PORT")
    .ok()
    .and_then(|p| p.parse().ok())
    .unwrap_or(3000);
  let host = std::env::var("HOST").unwrap_or_else(|_| "0.0.0.0".to_string());
  let static_dir = static_dir();

  let config = Config::from_env();
  if std::env::args().nth(1).as_deref() == Some("reset-admin") {
    return reset_admin(&config);
  }
  let demo = config.demo(std::env::var("KL_DEMO").ok().as_deref())?;
  let proxies = TrustedProxies::parse(&std::env::var("KL_TRUSTED_PROXIES").unwrap_or_default())?;
  let proxied = !proxies.is_empty();
  // Unlike the library database, no fallback: sessions in a temp directory
  // would vanish, and the admin with them.
  let tls = tls::Files::from_env()?;
  let mut auth = Auth::new(
    auth::store::Store::open(&config.auth_db_path())?,
    proxies,
    tls.is_some(),
  );
  let preset = std::env::var("KL_SETUP_TOKEN").ok();
  if let Some(token) = &preset {
    auth = auth.with_setup_token(token)?;
  }
  let db = match db::Db::open(&config.db_path()) {
    Ok(db) => db,
    // A cache, so anywhere writable will do rather than not serving at all.
    Err(e) => {
      let fallback = std::env::temp_dir().join("konigslibrary.db");
      eprintln!(
        "[konigslibrary] Cannot open {}: {e}; using {}",
        config.db_path().display(),
        fallback.display()
      );
      db::Db::open(&fallback)?
    }
  };
  // Start indexing before the first request asks for the list, without
  // holding up the server: a request that comes in first waits for it.
  if let Some(dir) = config.manga_dir() {
    let db = Arc::clone(&db);
    std::thread::spawn(move || db.refresh(&dir));
  }
  let state: SharedState = Arc::new(AppState {
    config,
    cache: ZipCache::new(),
    db,
    static_dir,
    auth,
    demo,
  });

  let addr: SocketAddr = format!("{host}:{port}").parse()?;
  let listener = std::net::TcpListener::bind(addr)?;
  listener.set_nonblocking(true)?;
  let bound = listener.local_addr()?;
  let scheme = if tls.is_some() { "https" } else { "http" };

  // A preset token is already known to whoever set it, and the desktop app
  // keeps its sidecar's output in a log users paste into bug reports.
  // A demo has no admin to create.
  let setup_token = state
    .auth
    .setup_token()
    .filter(|_| preset.is_none() && !demo);
  print_banner(scheme, bound.port(), setup_token.as_deref());
  if demo {
    println!("  Demo: anyone who can reach this server can read its library.\n");
  }
  if let Some(warning) = tls::plain_http_warning(tls.is_some(), proxied, bound.ip(), outward_ip()) {
    eprintln!("[konigslibrary] Warning: {warning}\n");
  }
  if std::env::var("NO_BROWSER").is_err() {
    open_browser(scheme, bound.port());
  }

  // ConnectInfo is what the login limit counts attempts by,
  // so the service has to be built with it.
  let app = routes::router(state).into_make_service_with_connect_info::<SocketAddr>();
  match tls {
    Some(files) => {
      let (config, watcher) = files.load().await?;
      tokio::spawn(watcher.run());
      axum_server::from_tcp_rustls(listener, config)?
        .serve(app)
        .await?
    }
    None => axum::serve(tokio::net::TcpListener::from_std(listener)?, app).await?,
  }

  Ok(())
}

/// `konigslibrary-server reset-admin`: for an admin who lost the password.
/// Being able to run it on the server's host is the proof of ownership.
fn reset_admin(config: &Config) -> Result<(), Box<dyn std::error::Error>> {
  let path = config.auth_db_path();
  auth::store::Store::open(&path)?.reset()?;
  println!(
    "Removed the admin, every session and known device from {}.",
    path.display()
  );
  println!("Restart the server: it prints a new setup token.");
  Ok(())
}

/// Where the built SPA lives. `KL_STATIC_DIR` is set by the desktop app, which
/// unpacks the client build into its resource directory.
fn static_dir() -> PathBuf {
  if let Ok(dir) = std::env::var("KL_STATIC_DIR") {
    return PathBuf::from(dir);
  }
  // Next to the binary, as shipped; falls back to the repo layout in dev.
  if let Ok(exe) = std::env::current_exe() {
    if let Some(dir) = exe.parent() {
      let candidate = dir.join("client");
      if candidate.is_dir() {
        return candidate;
      }
    }
  }
  PathBuf::from("build-local")
}

fn print_banner(scheme: &str, port: u16, setup_token: Option<&str>) {
  println!("\nkonigslibrary running on:");
  println!("  Local:   {scheme}://localhost:{port}");
  for addr in lan_addresses() {
    println!("  Network: {scheme}://{addr}:{port}");
  }
  if let Some(token) = setup_token {
    // Whoever reads the log is whoever runs the server.
    println!("\n  First run: open the page and create the admin with this setup token:");
    println!("  {token}");
  }
  println!();
}

/// Every non-loopback IPv4 address on the host, so the user can see which URL
/// to open on their phone.
fn lan_addresses() -> Vec<String> {
  outward_ip()
    .filter(|ip| !ip.is_loopback())
    .map(|ip| ip.to_string())
    .into_iter()
    .collect()
}

/// The IPv4 address the host reaches the internet from. Reading the routing
/// table would need a dependency; asking the OS which local address it would
/// use gets the same answer for the single-interface case that matters here.
/// No packet is sent.
fn outward_ip() -> Option<std::net::IpAddr> {
  let socket = std::net::UdpSocket::bind("0.0.0.0:0").ok()?;
  socket.connect("8.8.8.8:80").ok()?;
  socket.local_addr().ok().map(|addr| addr.ip())
}

fn open_browser(scheme: &str, port: u16) {
  let url = format!("{scheme}://localhost:{port}");
  let opener = if cfg!(target_os = "macos") {
    "open"
  } else if cfg!(target_os = "windows") {
    "explorer"
  } else {
    "xdg-open"
  };
  // Best-effort: a headless host simply has nothing to open.
  let _ = std::process::Command::new(opener).arg(&url).spawn();
}
