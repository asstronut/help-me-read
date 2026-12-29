'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/Button';
import { InlineAlert } from '@/components/ui/InlineAlert';

/** Allow and Deny. Both send the reader back to the program that asked. */
export function ConsentForm({ authorizationId }: { authorizationId: string }) {
  const [pending, setPending] = useState<'allow' | 'deny' | null>(null);
  const [failed, setFailed] = useState(false);

  async function answer(choice: 'allow' | 'deny') {
    setPending(choice);
    setFailed(false);
    try {
      const res = await fetch('/api/oauth/consent', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ authorizationId, allow: choice === 'allow' }),
      });
      // Signed out, or the link died meanwhile: loading the page again shows the sign-in or says so.
      if (res.status === 401 || res.status === 410) return window.location.reload();
      if (!res.ok) throw new Error(String(res.status));
      // The buttons stay off until the browser has left.
      window.location.href = ((await res.json()) as { redirectUrl: string }).redirectUrl;
    } catch {
      setPending(null);
      setFailed(true);
    }
  }

  return (
    <>
      {failed && <InlineAlert>That didn’t go through. Check your connection and try again.</InlineAlert>}
      <div className="flex gap-3">
        <Button variant="primary" className="flex-1" disabled={pending !== null} onClick={() => void answer('allow')}>
          {pending === 'allow' ? 'Allowing…' : 'Allow'}
        </Button>
        <Button className="flex-1" disabled={pending !== null} onClick={() => void answer('deny')}>
          {pending === 'deny' ? 'Denying…' : 'Deny'}
        </Button>
      </div>
    </>
  );
}
