import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { jwtSecret } from '../utils/secrets';
import { LEGACY_DEMO_EMAIL } from '../services/demoPolicy';

export interface AuthRequest extends Request {
  user?: {
    id: string;
    email: string;
    name: string;
    demoExpiresAt?: number;
  };
}

export const authenticate = (req: AuthRequest, res: Response, next: NextFunction): void => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({ success: false, message: 'Authorization token required' });
      return;
    }

    const token = authHeader.split(' ')[1];
    const secret = jwtSecret();

    const decoded = jwt.verify(token, secret) as NonNullable<AuthRequest['user']>;
    if (decoded.email === LEGACY_DEMO_EMAIL ||
        (decoded.demoExpiresAt !== undefined && decoded.demoExpiresAt * 1000 <= Date.now())) {
      res.status(401).json({ success: false, message: 'Demo workspace has expired' });
      return;
    }
    req.user = decoded;
    next();
  } catch (error) {
    res.status(401).json({ success: false, message: 'Invalid or expired authentication token' });
    return;
  }
};

export const requireLiveAccount = (req: AuthRequest, res: Response, next: NextFunction): void => {
  if (req.user?.demoExpiresAt !== undefined) {
    res.status(403).json({ success: false, message: 'This operation requires a regular account' });
    return;
  }
  next();
};
