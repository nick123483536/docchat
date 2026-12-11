// A failure whose message is safe and useful to show the user (e.g. "This PDF is password-protected.").
// Any other error is logged and reported as a generic message, so internals never leak.
export class UserFacingError extends Error {}

// An HTTP error from OpenAI. Holds only the status and OpenAI's error code (such as
// "invalid_api_key"), never the response body: a body can echo the input text,
// and this message is logged.
export class OpenAIError extends Error {
  readonly status: number;

  constructor(endpoint: string, status: number, errorCode: string | undefined) {
    super(`OpenAI ${endpoint} returned ${status}${errorCode ? ` (${errorCode})` : ""}`);
    this.name = "OpenAIError";
    this.status = status;
  }
}
