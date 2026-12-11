// Issues a short-lived public assertion for one native device key and one store role.
import { createClient } from 'npm:@supabase/supabase-js@2'
import { corsHeaders } from 'npm:@supabase/supabase-js@2/cors'

const MAX_SECONDS = 12 * 60 * 60
const PURPOSE = 'posflow-rlan-v1'
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const json = (body: unknown, status: number) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })

let keyPromise: Promise<CryptoKey> | undefined
function issuer() {
  if (!keyPromise) {
    const der = Uint8Array.from(atob(Deno.env.get('LEASE_SIGNING_PRIVATE_KEY') ?? ''), (c) => c.charCodeAt(0))
    keyPromise = crypto.subtle.importKey('pkcs8', der, { name: 'Ed25519' }, false, ['sign'])
  }
  return keyPromise
}
const base64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (req.method !== 'POST') return json({ error: 'method' }, 405)
  const auth = req.headers.get('Authorization')
  if (!auth?.startsWith('Bearer ')) return json({ error: 'unauthorized' }, 401)
  let pin = ''
  try {
    const body = await req.json()
    if (typeof body?.pin === 'string') pin = body.pin
  } catch { /* invalid body */ }
  if (!/^[a-f0-9]{64}$/.test(pin)) return json({ error: 'invalid device certificate fingerprint' }, 400)

  try {
    const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: auth } } })
    const { data: user, error: authError } = await db.auth.getUser(auth.slice(7))
    const uid = user?.user?.id
    if (authError || !uid || !uuid.test(uid)) return json({ error: 'unauthorized' }, 401)
    const [membership, resolved] = await Promise.all([
      db.from('user_roles').select('role,owner_id,is_active').eq('user_id', uid).maybeSingle(),
      db.rpc('get_owner_id', { _user_id: uid }),
    ])
    if (membership.error || resolved.error) return json({ error: 'membership unavailable' }, 503)
    const row = membership.data
    const owner = resolved.data
    if (!row || row.is_active === false || typeof owner !== 'string' || !uuid.test(owner)) return json({ error: 'membership denied' }, 403)
    const role = owner === uid && ['boss', 'admin'].includes(row.role) ? 'owner'
      : owner !== uid && row.role === 'cashier' && row.owner_id === owner ? 'cashier' : null
    if (!role) return json({ error: 'role denied' }, 403)
    const issued = Math.floor(Date.now() / 1000)
    const expires = issued + MAX_SECONDS
    const payload = new TextEncoder().encode([PURPOSE, owner, role, uid, pin, issued, expires].join(':'))
    const signature = new Uint8Array(await crypto.subtle.sign('Ed25519', await issuer(), payload))
    return json({ credential: base64url(payload) + '.' + base64url(signature), expires, owner, uid, role }, 200)
  } catch {
    return json({ error: 'LAN credential service unavailable' }, 503)
  }
})
