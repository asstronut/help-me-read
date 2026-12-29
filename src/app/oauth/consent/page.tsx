import Link from 'next/link';
import { redirect } from 'next/navigation';
import { connection } from 'next/server';
import { Suspense, type ReactNode } from 'react';
import { ConsentForm } from '@/components/oauth/ConsentForm';
import { buttonClasses } from '@/components/ui/Button';
import { AUTHORIZATION_PARAM, isDeadAuthorization, parseAuthorizationId } from '@/lib/oauth/authorization';
import { createClient } from '@/lib/supabase/server';

const TITLE = 'font-serif text-[28px] leading-tight text-balance tracking-[-0.01em] [overflow-wrap:anywhere] sm:text-[32px]';

// What the read-only policies in supabase/migrations/0008_oauth_read_only.sql let the program do.
const CAN_READ = [
  'Your books, their text and your reading history',
  'Your highlights and notes',
  'Your questions and the AI’s answers',
  'Your vocab',
];
const CANNOT = ['Add, change or delete anything', 'Download your book files', 'See your settings or spending'];

function Access({ title, items }: { title: string; items: string[] }) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className="font-semibold">{title}</h2>
      <ul className="flex list-disc flex-col gap-1 pl-5">
        {items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    </section>
  );
}

function DeadLink() {
  return (
    <>
      <h1 className={TITLE}>This link no longer works</h1>
      <p className="text-base">It expired or was already used. Go back to Claude and connect again.</p>
      <Link href="/library" className={buttonClasses('secondary', 'self-start')}>
        Go to Library
      </Link>
    </>
  );
}

async function Consent({ searchParams }: PageProps<'/oauth/consent'>): Promise<ReactNode> {
  const authorizationId = parseAuthorizationId((await searchParams)[AUTHORIZATION_PARAM]);
  await connection();
  if (!authorizationId) return <DeadLink />;

  const supabase = await createClient();
  const { data, error } = await supabase.auth.oauth.getAuthorizationDetails(authorizationId);
  if (isDeadAuthorization(error)) return <DeadLink />;
  if (error) throw error;
  // Allowed before: Supabase has already answered, so there is nothing to ask.
  if ('redirect_url' in data) redirect(data.redirect_url);

  return (
    <>
      <h1 className={TITLE}>Let {data.client.name} read your library?</h1>
      <Access title="It can read" items={CAN_READ} />
      <Access title="It can’t" items={CANNOT} />
      <p className="text-muted [overflow-wrap:anywhere]">
        Either way, you go back to{' '}
        <strong className="font-semibold text-ink">{new URL(data.redirect_uri).host || data.redirect_uri}</strong>.
      </p>
      <ConsentForm authorizationId={authorizationId} />
    </>
  );
}

/** Where Supabase sends the reader when a program (Claude) asks to sign in as them. */
export default function ConsentPage(props: PageProps<'/oauth/consent'>) {
  return (
    <main className="flex flex-1 flex-col px-5 py-8 sm:px-8">
      <span className="font-serif text-xl italic">help me read</span>
      <div className="mx-auto flex w-full max-w-[26rem] flex-1 flex-col justify-center gap-6 py-6 text-sm sm:py-8">
        <Suspense>
          <Consent {...props} />
        </Suspense>
      </div>
    </main>
  );
}
