# Agentring to Rust Conversion Work Plan

## Repository: https://github.com/mutonby/agentring

### Current Components
1. **Relay** (TypeScript/Node.js) - Server: pairing, messages, call state, push, LiveKit tokens
2. **Daemon** (Python) - CLI, MCP server, voice AI
3. **Android App** (Kotlin) - Native call screen, messages
4. **iPhone App** (Swift) - CallKit, PushKit
5. **LiveKit** - WebRTC call audio
6. **Firebase** - Push notifications for locked phones

### Conversion Objective
Rewrite relay and daemon in Rust while maintaining functionality.

## Detailed Phase breakdown

### Phase 1: Project Setup and Foundation (2 weeks)
**1.1 Repository Structure Analysis**
- Examine current relay directory structure at https://github.com/mutonby/agentring/tree/main/relay
- Examine daemon directory structure at https://github.com/mutonby/agentring/tree/main/daemon
- Identify all package.json dependencies and Python requirements.txt
- Set up Rust workspace with cargo workspace

**1.2 Key Dependencies Mapping**
| Category | TypeScript/Python | Rust Equivalent |
|----------|-------------------|-----------------|
| Web framework | express | axum or actix-web |
| Real-time socket | socket.io | tokio + tungstenite |
| Firebase | firebase-admin | firebase-server-sdk-rs or HTTP API |
| LiveKit | livekit-client | livekit-rs or custom WebRTC |
| JWT | jsonwebtoken | jsonwebtoken-rust |
| SQLite | sqlite3 | rusqlite or sqlx |
| Crypto | cryptography | rust-crypto or native OpenSSL |
| HTTP client | axios | reqwest |
| Async framework | async/await | tokio |

**1.3 Rust Workspace Structure**
```
agentring/
├── Cargo.toml (workspace)
├── relay/
│   ├── Cargo.toml
│   ├── src/
│   │   ├── main.rs
│   │   ├── routes.rs
│   │   ├── handlers.rs
│   │   └── models.rs
│   └── ...
├── daemon/
│   ├── Cargo.toml
│   ├── src/
│   │   ├── main.rs
│   │   ├── cli.rs
│   │   ├── mcp_server.rs
│   │   ├── voice.rs
│   │   └── config.rs
│   └── ...
├── relay-docker/
└── ...
```

### Phase 2: Relay Conversion (4 weeks)

**2.1 Core HTTP Server (axum)**
- Replace Express with axum + tower
- Implement all relay endpoints:
  - GET /healthz - Health check
  - POST /pairing - Device pairing
  - GET /pairing/qr - QR code for pairing
  - POST /messages - Message routing
  - GET /call/state - Call status
  - POST /call/start - Initiate call
  - GET /token - LiveKit token generation
  - POST /push - FCM push notification

**2.2 Database Integration**
- Current: SQLite (based on docs references)
- Rust: sqlx with SQLite support
- Migrate existing schema
- Connection pooling via deadpool-sqlite or sqlx's built-in

**2.3 Authentication**
- API key validation (from daemon)
- Rate limiting via tokio-rate-limit
- Input validation with serde

**2.4 Key Relay Endpoints in Rust**

**2.4.1 Pairing Endpoint**
```rust
// Current TS: POST /pairing { device_id, public_key }
// Rust: axum handler with JSON deserialization
async fn pairing_handler(State(app): State<AppState>, Json(payload): Json<PairingRequest>) -> Result<Json<PairingResponse>, ApiError> {
    // Generate pairing QR code
    // Validate device token
    // Store session
}
```

**2.4.2 LiveKit Token Endpoint**
```rust
// Current: Generate JWT with LiveKit capabilities
// Rust: Use jsonwebtoken crate with LiveKit-specific claims
async fn token_handler(State(app): State<AppState>) -> Result<Json<TokenResponse>, ApiError> {
    let token = livekit::AccessToken::new(
        app.config.livekit_api_key.clone(),
        app.config.livekit_api_secret.clone(),
    ).room(app.config.room_name.clone())
    .user_name(user_name.clone())
    .can_publish(true)
    .can_subscribe(true)
    .build()?;
    Ok(Json(TokenResponse { token: token.to_jwt() }))
}
```

**2.5 Security Considerations**
- HTTPS enforcement
- API key rotation support
- Secret management (environment variables)
- CORS configuration

### Phase 3: Daemon Conversion (4 weeks)

**3.1 CLI Replacement**
- Current: Python click-based CLI
- Rust: clap with derive macro or argh
- Commands to convert:
  - `agentring init` - Config initialization
  - `agentring serve` - Start daemon
  - `agentring mcp` - MCP server operations
  - `agentring voice` - Voice AI management

**3.2 MCP Server**
- Current: Python stdio/HTTP JSON-RPC loop
- Rust: axum + serde_json for JSON-RPC over stdio
- Tools to implement:
  - `send_message` - Send message to phone
  - `get_replies` - Get agent replies
  - `call` - Initiate call
  - `status` - Get system status

**3.3 Voice AI Integration**
- Current: Python voice worker
- Rust: tokio-based async
- Provider support:
  - Gemini Live (default)
  - OpenAI Realtime
  - Grok Voice (xAI)
  - Phonic
  - Local (llama.cpp via CLI)

**3.4 Configuration**
- Current: .env file
- Rust: serde deserialization from .env
- Environment variables: AGENTRING_VOICE_PROVIDER, API keys, etc.

### Phase 4: Infrastructure (1 week)

**4.1 Docker Updates**
- Multi-stage builds for Rust binaries
- Smaller final images (no Node/Python runtime)
- Updated docker-compose.yml

**4.2 Caddy Configuration**
- Maintain existing reverse proxy setup
- Update service endpoints for Rust ports

**4.3 Environment Migration**
- Update .env.example
- Migrate all API key handling

### Phase 5: Testing (2 weeks)

**5.1 Unit Tests**
- Convert Jest/Pytest to cargo test
- Test individual handlers and functions

**5.2 Integration Tests**
- Test relay daemon communication
- Test MCP tool execution
- Test voice AI flows

**5.3 End-to-End**
- Full call flow: agent → relay → daemon → phone
- Push notification to locked phone
- Call transcript retrieval

## Timeline and Milestones

| Phase | Duration | Key Deliverables |
|-------|----------|------------------|
| 1 | 2 weeks | Rust workspace, dependency mapping, scaffold |
| 2 | 4 weeks | Relay: health, pairing, messages, call state, tokens, push |
| 3 | 4 weeks | Daemon: CLI, MCP server, voice AI, config |
| 4 | 1 week | Docker multi-stage builds, Caddy updates |
| 5 | 2 weeks | Unit tests, integration tests, e2e flows |
| **Total** | **15 weeks** | **Production-ready Rust services** |

## Risk Assessment

### High Priority Risks
1. **Voice AI Parity** - Rust voice worker must match Python capabilities (Gemini Live, OpenAI Realtime, etc.)
2. **LiveKit WebRTC** - Ensure audio transport reliability matches current implementation
3. **Firebase Push** - Maintain push notification delivery for locked phone calls
4. **MCP Protocol** - Preserve all JSON-RPC tool signatures and behavior

### Medium Priority Risks
1. **Database Migration** - SQLite schema to sqlx migrations
2. **QR Pairing Flow** - Must maintain security and UX
3. **Session Management** - State synchronization between relay and daemon

### Low Priority Risks
1. **Non-essential Features** - Can be deferred to post-MVP
2. **Code Comments** - Can be improved during conversion

## Success Criteria
- [ ] All relay endpoints functional with axum
- [ ] MCP server with all tools (send_message, get_replies, call, status)
- [ ] Voice AI integration with Gemini Live (default provider)
- [ ] Pairing flow preserves security and QR code generation
- [ ] Push notifications work for locked phone incoming calls
- [ ] Docker deployment produces working Rust binaries
- [ ] Existing test coverage maintained or improved