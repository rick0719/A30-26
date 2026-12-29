/**
 * A30 Live Google Workspace Client
 * Usa o access token em memoria (obtido via signInWithGoogleForGmail) para ler
 * dados reais de Gmail, Calendar, Drive, Docs, Sheets, Slides, Tasks, Contacts,
 * Meet, Chat e Classroom — sem mock e sem gravar token em localStorage.
 */

export interface WorkspaceLiveSnapshot {
  gmail: Array<{ id: string; snippet?: string }>;
  calendar: Array<{ id: string; summary: string; start: string }>;
  drive: Array<{ id: string; name: string; mimeType: string }>;
  tasks: Array<{ id: string; title: string; status: string }>;
  contacts: Array<{ resourceName: string; name: string; email?: string }>;
  classroom: Array<{ id: string; name: string; section?: string }>;
  chatSpaces: Array<{ name: string; displayName: string }>;
  errors: Record<string, string>;
}

async function fetchGoogleJson(url: string, token: string) {
  const resp = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error(data?.error?.message || `HTTP ${resp.status}`);
  }
  return data;
}

export async function fetchAllWorkspaceLive(token: string): Promise<WorkspaceLiveSnapshot> {
  const snap: WorkspaceLiveSnapshot = {
    gmail: [],
    calendar: [],
    drive: [],
    tasks: [],
    contacts: [],
    classroom: [],
    chatSpaces: [],
    errors: {},
  };

  const nowIso = encodeURIComponent(new Date().toISOString());

  await Promise.all([
    fetchGoogleJson('https://gmail.googleapis.com/gmail/v1/users/me/messages?maxResults=6', token)
      .then((d) => {
        snap.gmail = (d.messages || []).map((m: { id: string }) => ({ id: m.id }));
      })
      .catch((e) => { snap.errors.gmail = e.message; }),

    fetchGoogleJson(
      `https://www.googleapis.com/calendar/v3/calendars/primary/events?timeMin=${nowIso}&maxResults=8&singleEvents=true&orderBy=startTime`,
      token
    )
      .then((d) => {
        snap.calendar = (d.items || []).map((ev: any) => ({
          id: ev.id,
          summary: ev.summary || '(Sem titulo)',
          start: ev.start?.dateTime || ev.start?.date || '',
        }));
      })
      .catch((e) => { snap.errors.calendar = e.message; }),

    fetchGoogleJson(
      'https://www.googleapis.com/drive/v3/files?pageSize=12&fields=files(id,name,mimeType)&orderBy=modifiedTime%20desc',
      token
    )
      .then((d) => {
        snap.drive = d.files || [];
      })
      .catch((e) => { snap.errors.drive = e.message; }),

    fetchGoogleJson('https://tasks.googleapis.com/tasks/v1/lists/@default/tasks?maxResults=10', token)
      .then((d) => {
        snap.tasks = (d.items || []).map((t: any) => ({
          id: t.id,
          title: t.title || '(Sem titulo)',
          status: t.status || 'needsAction',
        }));
      })
      .catch((e) => { snap.errors.tasks = e.message; }),

    fetchGoogleJson(
      'https://people.googleapis.com/v1/people/me/connections?pageSize=10&personFields=names,emailAddresses',
      token
    )
      .then((d) => {
        snap.contacts = (d.connections || []).map((c: any) => ({
          resourceName: c.resourceName,
          name: c.names?.[0]?.displayName || '(Sem nome)',
          email: c.emailAddresses?.[0]?.value,
        }));
      })
      .catch((e) => { snap.errors.contacts = e.message; }),

    fetchGoogleJson('https://classroom.googleapis.com/v1/courses?pageSize=8', token)
      .then((d) => {
        snap.classroom = (d.courses || []).map((c: any) => ({
          id: c.id,
          name: c.name || '(Sem nome)',
          section: c.section,
        }));
      })
      .catch((e) => { snap.errors.classroom = e.message; }),

    fetchGoogleJson('https://chat.googleapis.com/v1/spaces?pageSize=8', token)
      .then((d) => {
        snap.chatSpaces = (d.spaces || []).map((s: any) => ({
          name: s.name,
          displayName: s.displayName || s.name,
        }));
      })
      .catch((e) => { snap.errors.chat = e.message; }),
  ]);

  return snap;
}

export async function createGoogleCalendarEvent(
  token: string,
  input: { summary: string; startIso: string; endIso: string; description?: string }
) {
  const resp = await fetch('https://www.googleapis.com/calendar/v3/calendars/primary/events', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      summary: input.summary,
      description: input.description || '',
      start: { dateTime: input.startIso },
      end: { dateTime: input.endIso },
    }),
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) throw new Error(data?.error?.message || `Calendar HTTP ${resp.status}`);
  return data;
}
