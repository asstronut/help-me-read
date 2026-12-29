import { createMcpHandler } from '@modelcontextprotocol/server';
import { requireTokenUser } from '@/lib/mcp/auth.server';
import { createLibraryServer } from '@/lib/mcp/server';

/** The read-only MCP server Claude connects to. Nothing is kept between requests. */
async function handle(req: Request) {
  try {
    const supabase = await requireTokenUser(req);
    return await createMcpHandler(() => createLibraryServer(supabase)).fetch(req);
  } catch (e) {
    if (e instanceof Response) return e;
    throw e;
  }
}

export { handle as DELETE, handle as GET, handle as POST };
