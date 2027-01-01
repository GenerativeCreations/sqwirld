// B9: protocol version for the client <-> server WS handshake. The server includes it in the
// `welcome` payload; the client compares its OWN compiled-in value against the server's and
// reloads on a mismatch. This works precisely because ES modules are cached in memory at page
// load — a tab left open across a Railway deploy reconnects with in-memory creds but is still
// running the OLD compiled-in PROTO, which is exactly the skew we detect.
//
// RULE: bump this integer in ANY commit that changes a WS message shape — AND in any commit
// that changes shared/ generation or item bases visible to the client, even when no WS message
// shape literally changes. A stale client's compiled-in shared/ code can desync from a generation
// change, or crash on an item base it doesn't know, exactly the same failure mode as a shape
// mismatch. An unbumped PROTO is this feature's failure mode — a changed shape (or shared/ change)
// under the same PROTO produces silent, confusing half-working behavior and unreliable bug reports.
export const PROTO = 61;
