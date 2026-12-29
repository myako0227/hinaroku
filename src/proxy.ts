import { NextResponse, type NextRequest } from 'next/server'
import { isLocalRequest } from '@/lib/local-request'

export function proxy(request: NextRequest): NextResponse {
  const allowed = isLocalRequest({
    method: request.method,
    host: request.headers.get('host'),
    origin: request.headers.get('origin'),
    fetchSite: request.headers.get('sec-fetch-site'),
  })
  return allowed ? NextResponse.next() : new NextResponse('この PC のブラウザから開いてください。', { status: 403 })
}
