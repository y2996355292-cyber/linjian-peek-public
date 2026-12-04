# Isolated safe MCP (0.1.0)

Separate service; does not import or connect to the original phone service. It manages temporary reminder notes only, with no alarm, notification, or calendar synchronization. Notes are isolated by authenticated subject and lost on restart.

Render: create a separate Node web service using root directory mcp-safe, build command npm install, start command npm start. Set AUTH0_ISSUER to your HTTPS Auth0 issuer (including trailing slash), and MCP_RESOURCE_URL to the new service's HTTPS /mcp URL. In Auth0 configure an API with that exact URL as audience, RS256 signing, and reminders:manage permission. Use an OAuth client with authorization code + PKCE and the connector's registered callback URL. Grant only the reminder scope. Never reuse the original phone token. Use short-lived access tokens; revoke the grant in Auth0 to prevent renewal (already issued JWTs may remain valid until expiration).

Health: GET /health. Protected resource metadata: GET /.well-known/oauth-protected-resource/mcp. MCP: POST /mcp. Requests without valid audience, issuer, signature, expiry or scope are rejected.

Before relying on this service, install dependencies, run npm run check, test unauthorized requests, valid tokens, incorrect audience/scope, and isolation between two subjects. OAuth client compatibility and live deployment are not yet verified. Original service and deployment remain unchanged.
