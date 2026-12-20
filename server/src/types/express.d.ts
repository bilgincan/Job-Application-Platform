// Adds the fields our middleware puts on the request.
declare global {
  namespace Express {
    interface Request {
      /** Id of the signed-in user (the impersonated user during impersonation), set by requireAuth. */
      userId: string;
      /** Role of that user. */
      userRole: 'user' | 'admin';
      /** Id of the admin when this session is an impersonation, otherwise undefined. */
      impersonatorId?: string;
    }
  }
}

export {};
