use base64::Engine;
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::collections::HashMap;
use std::time::Duration;
use tauri::http::{Request, Response, StatusCode};
use url::Url;

const DROP_REQUEST_HEADERS: &[&str] = &[
    "host",
    "origin",
    "referer",
    "cookie",
    "connection",
    "content-length",
    "accept-encoding",
    "x-origin",
    "sec-fetch-site",
    "sec-fetch-mode",
    "sec-fetch-dest",
    "sec-fetch-storage-access",
    "expect",
    "keep-alive",
    "transfer-encoding",
    "te",
    "trailer",
    "upgrade",
    "proxy-connection",
];

const DROP_RESPONSE_HEADERS: &[&str] = &[
    "content-encoding",
    "content-length",
    "transfer-encoding",
    "connection",
    "set-cookie",
    "alt-svc",
    "strict-transport-security",
    "access-control-allow-origin",
    "access-control-allow-credentials",
    "access-control-expose-headers",
];

fn allowed_proxy_host(host: &str) -> bool {
    host == "music.youtube.com"
        || host == "www.youtube.com"
        || host == "youtube.com"
        || host == "s.youtube.com"
        || host.ends_with(".googlevideo.com")
        || host.ends_with(".ytimg.com")
        || host.ends_with(".ggpht.com")
        || host.ends_with(".googleusercontent.com")
}

fn identity_headers_for(url: &Url) -> Vec<(&'static str, &'static str)> {
    let host = url.host_str().unwrap_or_default();
    let path = url.path();
    let query = url.query().unwrap_or_default();

    if host.ends_with(".googlevideo.com") {
        // Direct URLs minted for VISIONOS or ANDROID_VR must carry no Origin or Referer.
        if query.split('&').any(|kv| kv == "c=VISIONOS" || kv == "c=ANDROID_VR") {
            return Vec::new();
        }
        return vec![
            ("origin", "https://www.youtube.com"),
            ("referer", "https://www.youtube.com/"),
        ];
    }
    if host == "music.youtube.com" || host == "s.youtube.com" {
        return vec![
            ("origin", "https://music.youtube.com"),
            ("referer", "https://music.youtube.com/"),
            ("x-origin", "https://music.youtube.com"),
        ];
    }
    if host == "www.youtube.com" && (path.starts_with("/youtubei/") || path.starts_with("/api/jnn/"))
    {
        return vec![
            ("origin", "https://www.youtube.com"),
            ("referer", "https://www.youtube.com/"),
            ("x-origin", "https://www.youtube.com"),
        ];
    }
    Vec::new()
}

fn cors_response(status: u16, content_type: &str, body: Vec<u8>) -> Response<Vec<u8>> {
    Response::builder()
        .status(StatusCode::from_u16(status).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR))
        .header("content-type", content_type)
        .header("access-control-allow-origin", "*")
        .header("access-control-allow-methods", "GET, POST, HEAD, OPTIONS")
        .header("access-control-allow-headers", "*")
        .header("access-control-expose-headers", "*")
        .body(body)
        .unwrap()
}

pub fn build_http_client() -> reqwest::Client {
    reqwest::Client::builder()
        .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")
        .timeout(Duration::from_secs(45))
        .redirect(reqwest::redirect::Policy::limited(6))
        .build()
        .expect("Failed to construct reqwest HTTP client")
}

/// Handles `http://hmproxy.localhost/...` inside WebView2 with zero network ports exposed.
pub async fn handle_hmproxy_request(
    client: reqwest::Client,
    request: Request<Vec<u8>>,
) -> Response<Vec<u8>> {
    let method_str = request.method().as_str().to_uppercase();
    if method_str == "OPTIONS" {
        return Response::builder()
            .status(StatusCode::NO_CONTENT)
            .header("access-control-allow-origin", "*")
            .header("access-control-allow-methods", "GET, POST, HEAD, OPTIONS")
            .header("access-control-allow-headers", "*")
            .header("access-control-expose-headers", "*")
            .header("access-control-max-age", "86400")
            .body(Vec::new())
            .unwrap();
    }

    let path = request.uri().path();
    if path == "/bridge" || path == "/__bridge" {
        if method_str != "POST" {
            return cors_response(
                405,
                "application/json",
                br#"{"ok":false,"error":{"code":"protocol","message":"POST only"}}"#.to_vec(),
            );
        }
        let result = handle_local_bridge_json(&client, request.body()).await;
        return cors_response(
            200,
            "application/json",
            serde_json::to_vec(&result).unwrap_or_default(),
        );
    }

    // Extract target URL from `/proxy/<encoded>` or `/__proxy/<encoded>` or `?url=<encoded>`.
    let raw_encoded = path
        .strip_prefix("/proxy/")
        .or_else(|| path.strip_prefix("/__proxy/"))
        .map(|s| s.to_string())
        .or_else(|| {
            request.uri().query().and_then(|q| {
                q.split('&')
                    .find_map(|kv| kv.strip_prefix("url="))
                    .map(|s| s.to_string())
            })
        });

    let Some(encoded) = raw_encoded else {
        return cors_response(400, "text/plain", b"Missing proxy URL".to_vec());
    };

    let decoded = match urlencoding::decode(&encoded) {
        Ok(d) => d.into_owned(),
        Err(_) => return cors_response(400, "text/plain", b"Invalid URL encoding".to_vec()),
    };

    let target = match Url::parse(&decoded) {
        Ok(u) => u,
        Err(_) => return cors_response(400, "text/plain", b"Bad proxy URL".to_vec()),
    };

    let host = target.host_str().unwrap_or_default();
    if target.scheme() != "https" || !allowed_proxy_host(host) {
        return cors_response(
            403,
            "text/plain",
            format!("hmproxy refuses host {host}").into_bytes(),
        );
    }

    let req_method = reqwest::Method::from_bytes(method_str.as_bytes()).unwrap_or(reqwest::Method::GET);
    let mut builder = client.request(req_method.clone(), target.clone());

    for (name, value) in request.headers().iter() {
        let lower = name.as_str().to_ascii_lowercase();
        if DROP_REQUEST_HEADERS.contains(&lower.as_str()) {
            continue;
        }
        if let Ok(v_str) = value.to_str() {
            builder = builder.header(lower, v_str);
        }
    }
    for (k, v) in identity_headers_for(&target) {
        builder = builder.header(k, v);
    }

    if req_method != reqwest::Method::GET && req_method != reqwest::Method::HEAD && !request.body().is_empty() {
        builder = builder.body(request.body().clone());
    }

    let upstream = match builder.send().await {
        Ok(r) => r,
        Err(e) => {
            return cors_response(
                502,
                "text/plain",
                format!("Proxy fetch failed: {e}").into_bytes(),
            )
        }
    };

    let status = upstream.status().as_u16();
    let mut resp_builder = Response::builder()
        .status(StatusCode::from_u16(status).unwrap_or(StatusCode::BAD_GATEWAY))
        .header("access-control-allow-origin", "*")
        .header("access-control-expose-headers", "*");

    for (k, v) in upstream.headers().iter() {
        let lower = k.as_str().to_ascii_lowercase();
        if DROP_RESPONSE_HEADERS.contains(&lower.as_str()) {
            continue;
        }
        if let Ok(val_str) = v.to_str() {
            resp_builder = resp_builder.header(k.as_str(), val_str);
        }
    }

    let bytes = if req_method == reqwest::Method::HEAD {
        Vec::new()
    } else {
        match upstream.bytes().await {
            Ok(b) => b.to_vec(),
            Err(e) => {
                return cors_response(
                    502,
                    "text/plain",
                    format!("Proxy body read failed: {e}").into_bytes(),
                )
            }
        }
    };

    resp_builder.body(bytes).unwrap_or_else(|_| {
        cors_response(500, "text/plain", b"Failed to construct proxy response".to_vec())
    })
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct HttpRequestParams {
    url: String,
    method: Option<String>,
    headers: Option<HashMap<String, String>>,
    body: Option<String>,
    body_encoding: Option<String>,
    auth: Option<bool>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct BridgeHttpResponse {
    status: u16,
    headers: HashMap<String, String>,
    url: String,
    body_encoding: &'static str,
    body: String,
}

async fn server_fetch(
    client: &reqwest::Client,
    params: HttpRequestParams,
    extra_headers: Vec<(&'static str, &'static str)>,
) -> Result<BridgeHttpResponse, (&'static str, String)> {
    let parsed_url = Url::parse(&params.url).map_err(|e| ("protocol", format!("Bad URL: {e}")))?;
    let method_str = params.method.unwrap_or_else(|| "GET".to_string()).to_uppercase();
    let method =
        reqwest::Method::from_bytes(method_str.as_bytes()).unwrap_or(reqwest::Method::GET);

    let mut builder = client.request(method, parsed_url.clone());
    if let Some(hdrs) = params.headers {
        for (k, v) in hdrs {
            let lower = k.to_ascii_lowercase();
            if !DROP_REQUEST_HEADERS.contains(&lower.as_str()) {
                builder = builder.header(lower, v);
            }
        }
    }
    for (k, v) in extra_headers {
        builder = builder.header(k, v);
    }

    if let Some(body_str) = params.body {
        if params.body_encoding.as_deref() == Some("base64") {
            let bytes = base64::engine::general_purpose::STANDARD
                .decode(body_str)
                .map_err(|e| ("protocol", format!("Invalid base64 body: {e}")))?;
            builder = builder.body(bytes);
        } else {
            builder = builder.body(body_str);
        }
    }

    let response = builder
        .send()
        .await
        .map_err(|e| ("network", e.to_string()))?;
    let status = response.status().as_u16();
    let final_url = response.url().to_string();
    let content_type = response
        .headers()
        .get("content-type")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_ascii_lowercase();

    let mut out_headers = HashMap::new();
    for (k, v) in response.headers().iter() {
        let lower = k.as_str().to_ascii_lowercase();
        if !DROP_RESPONSE_HEADERS.contains(&lower.as_str()) {
            if let Ok(s) = v.to_str() {
                out_headers.insert(lower, s.to_string());
            }
        }
    }

    let bytes = response
        .bytes()
        .await
        .map_err(|e| ("network", e.to_string()))?;
    let textual = content_type.is_empty()
        || content_type.contains("json")
        || content_type.contains("text")
        || content_type.contains("javascript")
        || content_type.contains("xml")
        || content_type.contains("html");

    if textual {
        Ok(BridgeHttpResponse {
            status,
            headers: out_headers,
            url: final_url,
            body_encoding: "text",
            body: String::from_utf8_lossy(&bytes).into_owned(),
        })
    } else {
        Ok(BridgeHttpResponse {
            status,
            headers: out_headers,
            url: final_url,
            body_encoding: "base64",
            body: base64::engine::general_purpose::STANDARD.encode(&bytes),
        })
    }
}

/// Standalone local bridge fallback (`ping`, `yt.fetch`, `lyrics.fetch`, `addon.fetch`, `lyrics.permissions`).
pub async fn handle_local_bridge_method(
    client: &reqwest::Client,
    method: &str,
    params: serde_json::Value,
) -> Result<serde_json::Value, (&'static str, String)> {
    match method {
        "ping" => Ok(json!({
            "version": "desktop-standalone",
            "protocol": 1,
            "browser": "chromium",
            "capabilities": ["yt", "lyrics", "addon"]
        })),
        "yt.fetch" => {
            let req: HttpRequestParams = serde_json::from_value(params)
                .map_err(|e| ("protocol", format!("Bad yt.fetch params: {e}")))?;
            if req.auth == Some(true) {
                return Err((
                    "unauthenticated",
                    "Signed-in YouTube Music requests require connecting the Hello Music Chrome Extension.".to_string(),
                ));
            }
            let parsed = Url::parse(&req.url).map_err(|e| ("protocol", e.to_string()))?;
            let host = parsed.host_str().unwrap_or_default();
            let allowed = (host == "www.youtube.com" && parsed.path().starts_with("/api/jnn/"))
                || host == "www.youtube.com"
                || host == "music.youtube.com"
                || host == "s.youtube.com";
            if parsed.scheme() != "https" || !allowed {
                return Err(("forbidden", format!("yt.fetch doesn't serve {}", req.url)));
            }
            let extra = identity_headers_for(&parsed);
            let res = server_fetch(client, req, extra).await?;
            Ok(serde_json::to_value(res).unwrap())
        }
        "lyrics.fetch" => {
            let req: HttpRequestParams = serde_json::from_value(params)
                .map_err(|e| ("protocol", format!("Bad lyrics.fetch params: {e}")))?;
            let parsed = Url::parse(&req.url).map_err(|e| ("protocol", e.to_string()))?;
            let extra = if parsed.host_str() == Some("amp-api.music.apple.com") {
                vec![
                    ("origin", "https://music.apple.com"),
                    ("referer", "https://music.apple.com/"),
                ]
            } else {
                Vec::new()
            };
            let res = server_fetch(client, req, extra).await?;
            Ok(serde_json::to_value(res).unwrap())
        }
        "addon.fetch" => {
            let req: HttpRequestParams = serde_json::from_value(params)
                .map_err(|e| ("protocol", format!("Bad addon.fetch params: {e}")))?;
            let res = server_fetch(client, req, Vec::new()).await?;
            Ok(serde_json::to_value(res).unwrap())
        }
        "lyrics.permissions" => {
            let origins = params
                .get("origins")
                .cloned()
                .unwrap_or_else(|| json!([]));
            Ok(json!({ "granted": origins }))
        }
        "lyrics.requestPermissions" => Ok(json!({})),
        other => Err((
            "unsupported",
            format!("{other} requires the Hello Music Chrome Extension"),
        )),
    }
}

async fn handle_local_bridge_json(client: &reqwest::Client, body: &[u8]) -> serde_json::Value {
    let parsed: serde_json::Value = match serde_json::from_slice(body) {
        Ok(v) => v,
        Err(e) => {
            return json!({
                "ok": false,
                "error": { "code": "protocol", "message": format!("Invalid JSON: {e}") }
            })
        }
    };
    let method = parsed
        .get("method")
        .and_then(|m| m.as_str())
        .unwrap_or_default();
    let params = parsed.get("params").cloned().unwrap_or_else(|| json!({}));

    match handle_local_bridge_method(client, method, params).await {
        Ok(result) => json!({ "ok": true, "result": result }),
        Err((code, message)) => json!({
            "ok": false,
            "error": { "code": code, "message": message }
        }),
    }
}
