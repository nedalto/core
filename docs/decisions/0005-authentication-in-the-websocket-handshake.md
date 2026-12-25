# 0005. Authentication in the WebSocket handshake

Status: Accepted

## Context

The API grants full control of the home, so every connection needs a secret.
Clients include web apps, and the `WebSocket` of a browser cannot set headers: the only parts of the handshake it controls are the URL and the list of subprotocols.

## Decision

A client offers two WebSocket subprotocols, `nedalto` and the token, and declares the protocol version in `?v=`.
The hub selects `nedalto` and compares the token in constant time.
It accepts the upgrade whatever the token and the version, and on a wrong handshake closes at once, before processing any message, with `4401` for the subprotocols or `4426` for the version.

The exact rules are in [the protocol](../protocol.md#handshake).

## Alternatives

- **An `Authorization` header, for the clients that can send one**: browsers cannot, so they would still need the subprotocol, and the hub would take the token two ways.
- **The token in the query string**: URLs end up in the access logs of servers and proxies, such as a reverse proxy in front of the hub.
- **A session cookie**: the hub has no login to set one, and a browser can send it whatever site opens the connection, so every upgrade would need its `Origin` checked against a list of allowed sites.
- **Authenticate with the first message**, which the OWASP WebSocket Security Cheat Sheet prefers for browsers over a token in the URL: the hub would keep connections open before they authenticate, parse what they send, and need a deadline for those that never do; the subprotocol keeps the token out of the URL too.
- **The token as the only subprotocol**: a client fails a handshake whose response selects none of the subprotocols it offered, so the hub would have to select the token, which would come back in the response and remain the `protocol` of the client's `WebSocket`.
- **Refuse the upgrade with HTTP `401`**: the `WebSocket` of a browser does not expose the status, so a client could not tell a wrong token from a network failure.

## Consequences

One token serves every client: it grants everything, does not expire and cannot be revoked for one client alone, and nothing limits the attempts to guess it.
The token must be a valid subprotocol, an RFC 9110 §5.6.2 token, so the hub refuses to start with one that is not, naming the variable.
The token travels in a header that tools do not hide as they hide `Authorization`.
The hub checks no `Origin`: another site cannot send a token it does not have.

Revisit with a credential per client: a token that the hub issues, such as a JWT, would fit in the handshake as it is, and a login would need an HTTP endpoint, or methods served before authentication.
