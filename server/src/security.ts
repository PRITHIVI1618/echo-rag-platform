import bcrypt from 'bcryptjs'
import jwt from 'jsonwebtoken'
import type { Request, Response, NextFunction } from 'express'
import { config } from './config.js'
import { getDb } from './db.js'

export interface AuthUser {
  id: string
  organization_id: string
  email: string
  full_name: string
  role: string
  is_active: number
  created_at: string
}

export interface AuthRequest extends Request {
  user?: AuthUser
}

export function hashPassword(password: string): string {
  return bcrypt.hashSync(password, 10)
}

export function verifyPassword(plain: string, hashed: string): boolean {
  return bcrypt.compareSync(plain, hashed)
}

export function createAccessToken(userId: string, orgId: string, role: string): string {
  return jwt.sign(
    { sub: userId, org: orgId, role },
    config.jwtSecret,
    { expiresIn: `${config.jwtExpireMinutes}m` }
  )
}

export function requireAuth(req: AuthRequest, res: Response, next: NextFunction): void {
  const header = req.headers.authorization
  if (!header || !header.startsWith('Bearer ')) {
    res.status(401).json({ detail: 'Authentication required.' })
    return
  }
  const token = header.slice(7).trim()
  try {
    const payload = jwt.verify(token, config.jwtSecret) as { sub?: string }
    if (!payload.sub) {
      res.status(401).json({ detail: 'Invalid token payload.' })
      return
    }
    const db = getDb()
    const row = db
      .prepare('SELECT id, organization_id, email, full_name, role, is_active, created_at FROM users WHERE id = ? AND is_active = 1')
      .get(payload.sub) as AuthUser | undefined
    if (!row) {
      res.status(401).json({ detail: 'User not found or inactive.' })
      return
    }
    req.user = row
    next()
  } catch {
    res.status(401).json({ detail: 'Invalid or expired authentication token.' })
  }
}
