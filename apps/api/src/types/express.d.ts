// Adds the field requireAuth sets to Express's Request type.
import "express";

declare global {
  namespace Express {
    interface Request {
      userId?: string;
    }
  }
}
