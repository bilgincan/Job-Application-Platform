// Adds the fields our middleware puts on the request.
declare global {
  namespace Express {
    interface Request {
      /** Id of the signed-in user, set by requireAuth. */
      userId: string;
    }
  }
}

export {};
