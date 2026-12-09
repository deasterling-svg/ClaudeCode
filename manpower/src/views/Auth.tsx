// Sign-in (email code or link, no passwords) and first-time company setup.
import { useState, type FormEvent } from 'react'
import { supabase } from '../lib/supabase'
import { useStore } from '../store'
import { Field } from '../components/ui'

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', padding: 20, background: '#12263f' }}>
      <div className="card" style={{ width: 'min(420px, 100%)', padding: 28 }}>
        <div style={{ fontWeight: 700, fontSize: 22, marginBottom: 2 }}>⚡ CrewCast</div>
        <div className="muted" style={{ marginBottom: 20 }}>Electrical manpower planning</div>
        {children}
      </div>
    </div>
  )
}

export function SignIn() {
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [sent, setSent] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')

  const send = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setErr('')
    const { error } = await supabase!.auth.signInWithOtp({ email: email.trim(), options: { emailRedirectTo: window.location.origin } })
    setBusy(false)
    if (error) setErr(error.message)
    else setSent(true)
  }
  const verify = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setErr('')
    const { error } = await supabase!.auth.verifyOtp({ email: email.trim(), token: code.trim(), type: 'email' })
    setBusy(false)
    if (error) setErr(error.message)
  }

  return (
    <Shell>
      {!sent ? (
        <form onSubmit={send} className="grid" style={{ gap: 12 }}>
          <h2 style={{ margin: 0 }}>Sign in</h2>
          <Field label="Work email"><input type="email" required autoFocus value={email} onChange={(e) => setEmail(e.target.value)} style={{ fontSize: 16, padding: 10 }} /></Field>
          <button className="btn primary" disabled={busy} style={{ padding: 10 }}>{busy ? 'Sending…' : 'Email me a sign-in code'}</button>
          <div className="small muted">No password needed. New company? Sign in with your email, then set up your company. Crew members: use the email your office has on file.</div>
        </form>
      ) : (
        <form onSubmit={verify} className="grid" style={{ gap: 12 }}>
          <h2 style={{ margin: 0 }}>Check your email</h2>
          <div className="small">We sent a code and a sign-in link to <b>{email}</b>. Tap the link, or enter the code here.</div>
          <Field label="Code"><input inputMode="numeric" autoComplete="one-time-code" required autoFocus value={code} onChange={(e) => setCode(e.target.value)} style={{ fontSize: 20, padding: 10, letterSpacing: 4 }} /></Field>
          <button className="btn primary" disabled={busy} style={{ padding: 10 }}>{busy ? 'Checking…' : 'Sign in'}</button>
          <button type="button" className="btn link" onClick={() => { setSent(false); setCode('') }}>Use a different email</button>
        </form>
      )}
      {err && <div className="flag short" style={{ marginTop: 12 }}>{err}</div>}
    </Shell>
  )
}

export function CreateCompany() {
  const { session, signOut } = useStore()
  const [company, setCompany] = useState('')
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const create = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    const { error } = await supabase!.rpc('create_company', { company_name: company.trim(), your_name: name.trim() })
    if (error) {
      setErr(error.message)
      setBusy(false)
      return
    }
    window.location.reload()
  }
  return (
    <Shell>
      <form onSubmit={create} className="grid" style={{ gap: 12 }}>
        <h2 style={{ margin: 0 }}>Set up your company</h2>
        <div className="small muted">
          Signed in as <b>{session?.user.email}</b>. If your company already uses CrewCast, ask your office to add you with this email, then sign in again.
        </div>
        <Field label="Company name"><input type="text" required value={company} onChange={(e) => setCompany(e.target.value)} placeholder="e.g. Bright Line Electric" /></Field>
        <Field label="Your name"><input type="text" required value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <button className="btn primary" disabled={busy} style={{ padding: 10 }}>{busy ? 'Creating…' : 'Create company'}</button>
        <button type="button" className="btn link" onClick={signOut}>Sign out</button>
        {err && <div className="flag short">{err}</div>}
      </form>
    </Shell>
  )
}

export function Loading({ text = 'Loading…' }: { text?: string }) {
  return <Shell><div className="muted">{text}</div></Shell>
}
