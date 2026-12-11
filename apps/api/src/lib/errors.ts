// A failure whose message is safe and useful to show the user (e.g. "This PDF is password-protected.").
// Any other error is logged and reported as a generic message, so internals never leak.
export class UserFacingError extends Error {}
