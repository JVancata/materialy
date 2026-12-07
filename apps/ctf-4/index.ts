// This app is a CTF exercise and is vulnerable on purpose. Do not reuse this code anywhere else.
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import type { ErrorRequestHandler, Request, RequestHandler } from 'express';

type User = { id: number; name: string; role: 'admin' | 'user' };
type Post = {
    id: number;
    title: string;
    content: string;
    author: User;
    createdAt: string;
    editedAt?: string;
    flag?: string;
};
type StoredPost = Post & { editedBy: Set<number> };
type Session = { user: User; createdAt: number };

const app = express();
const port = 3000;

const FLAG = process.env.CTF_4_FLAG;

if (!FLAG) {
    console.error("No CTF_4_FLAG .env value specified! Killing process...");
    process.exit(1);
}

const SESSION_COOKIE = 'ctf-4-session';
const LIFETIME = 12 * 60 * 60 * 1000;
const CLEANUP_INTERVAL = 60 * 1000;
const MAX_SESSIONS = 1000;
const MAX_POSTS = 200;
const MAX_POSTS_PER_USER = 20;
const MAX_NAME_LENGTH = 30;
const MAX_TITLE_LENGTH = 100;
const MAX_CONTENT_LENGTH = 1000;

const ADMIN: User = { id: 17, name: 'Admin', role: 'admin' };
const KLARA: User = { id: 23, name: 'Klára', role: 'user' };
const DEFAULT_USERS = [ADMIN, KLARA];

const DEFAULT_POSTS: Post[] = [
    {
        id: 3,
        title: 'Plánovaná odstávka blogu',
        content: 'V pátek odpoledne bude blog chvíli mimo provoz. Stěhuju ho na nový server, který jsem našel ve sklepě.',
        author: ADMIN,
        createdAt: '2026-11-27T13:30:00.000Z',
    },
    {
        id: 2,
        title: 'Recenze nového automatu na kafe',
        content: 'Espresso chutná jako čaj, čaj chutná jako polévka a polévka došla. Dávám 4 z 10, protože aspoň vrací drobné.',
        author: KLARA,
        createdAt: '2026-11-18T09:15:00.000Z',
    },
    {
        id: 1,
        title: 'Vítejte na školním blogu!',
        content: 'Psát sem může každý, kdo se zaregistruje. Když v článku najdete překlep, klidně si ho opravte, upravovat ale můžete jenom svoje vlastní články.',
        author: ADMIN,
        createdAt: '2026-11-02T08:00:00.000Z',
    },
];

// Accounts and posts live only in memory and disappear after LIFETIME.
const sessions = new Map<string, Session>();
const toStoredPost = (post: Post): StoredPost => ({ ...post, editedBy: new Set() });
let defaultPosts = DEFAULT_POSTS.map(toStoredPost);
let studentPosts: StoredPost[] = [];
let nextUserId = 42;
let nextPostId = DEFAULT_POSTS.length + 1;

const isExpired = (timestamp: number) => timestamp < Date.now() - LIFETIME;

setInterval(() => {
    for (const [sessionId, session] of sessions) {
        if (isExpired(session.createdAt)) {
            sessions.delete(sessionId);
        }
    }

    studentPosts = studentPosts.filter((post) => !isExpired(Date.parse(post.createdAt)));

    // Default posts are never removed, only their edits are.
    defaultPosts = defaultPosts.map((post, index) =>
        post.editedAt && isExpired(Date.parse(post.editedAt)) ? toStoredPost(DEFAULT_POSTS[index]) : post,
    );
}, CLEANUP_INTERVAL);

const createSession = (name: string) => {
    const oldestSessionId = sessions.keys().next().value;
    if (oldestSessionId && sessions.size >= MAX_SESSIONS) {
        sessions.delete(oldestSessionId);
    }

    const sessionId = randomUUID();
    const user: User = { id: nextUserId++, name, role: 'user' };
    sessions.set(sessionId, { user, createdAt: Date.now() });
    return { sessionId, user };
};

const getSessionId = (request: Request) => {
    const prefix = `${SESSION_COOKIE}=`;
    const cookie = request.headers.cookie?.split('; ').find((cookie) => cookie.startsWith(prefix));
    return cookie?.slice(prefix.length) ?? '';
};

const getSession = (request: Request) => sessions.get(getSessionId(request));

// Ignores case and accents, so nobody can register as "admin" or "Klara".
const isNameTaken = (name: string) => {
    const users = [...DEFAULT_USERS, ...[...sessions.values()].map((session) => session.user)];
    return users.some((user) => user.name.localeCompare(name, 'cs', { sensitivity: 'base' }) === 0);
};

// The blog is shared, but everyone can see only the flags they found themselves.
const toVisiblePost = ({ editedBy, ...post }: StoredPost, viewer?: User): Post =>
    post.author.role === 'admin' && viewer && editedBy.has(viewer.id) ? { ...post, flag: FLAG } : post;

const isValidText = (value: unknown, maxLength: number): value is string =>
    typeof value === 'string' && value.trim().length > 0 && value.length <= maxLength;

app.use(express.json({ limit: '10kb' }));

app.get('/pico.css', (_request, response) => {
    response.sendFile(fileURLToPath(import.meta.resolve('@picocss/pico/css/pico.violet.min.css')));
});

app.use(express.static(join(import.meta.dirname, 'public')));

app.post('/api/register', (request, response) => {
    const { name } = request.body ?? {};

    if (!isValidText(name, MAX_NAME_LENGTH)) {
        response.status(422).json({ error: `Přezdívka musí mít 1 až ${MAX_NAME_LENGTH} znaků.` });
        return;
    }

    if (isNameTaken(name.trim())) {
        response.status(409).json({ error: 'Tahle přezdívka už je zabraná.' });
        return;
    }

    sessions.delete(getSessionId(request));
    const { sessionId, user } = createSession(name.trim());
    response.cookie(SESSION_COOKIE, sessionId, { httpOnly: true, sameSite: 'lax', maxAge: LIFETIME });
    response.status(201).json(user);
});

app.post('/api/logout', (request, response) => {
    sessions.delete(getSessionId(request));
    response.clearCookie(SESSION_COOKIE);
    response.json(null);
});

app.get('/api/me', (request, response) => {
    response.json(getSession(request)?.user ?? null);
});

app.get('/api/posts', (request, response) => {
    const viewer = getSession(request)?.user;
    response.json([...studentPosts, ...defaultPosts].map((post) => toVisiblePost(post, viewer)));
});

const validatePostRequest: RequestHandler = (request, response, next) => {
    const session = getSession(request);

    if (!session) {
        response.status(401).json({ error: 'Nejsi přihlášen*a. Nejdřív se zaregistruj.' });
        return;
    }

    const { title, content } = request.body ?? {};

    if (!isValidText(title, MAX_TITLE_LENGTH) || !isValidText(content, MAX_CONTENT_LENGTH)) {
        response.status(422).json({
            error: `Článek musí mít nadpis (max. ${MAX_TITLE_LENGTH} znaků) a text (max. ${MAX_CONTENT_LENGTH} znaků).`,
        });
        return;
    }

    response.locals.user = session.user;
    next();
};

app.post('/api/posts', validatePostRequest, (request, response) => {
    const user: User = response.locals.user;
    const { title, content } = request.body;

    const post = toStoredPost({
        id: nextPostId++,
        title,
        content,
        author: user,
        createdAt: new Date().toISOString(),
    });

    const ownPosts = studentPosts.filter((post) => post.author.id === user.id);

    if (ownPosts.length >= MAX_POSTS_PER_USER) {
        studentPosts = studentPosts.filter((post) => post !== ownPosts.at(-1));
    }

    studentPosts = [post, ...studentPosts].slice(0, MAX_POSTS);
    response.status(201).json(toVisiblePost(post, user));
});

app.put('/api/posts/:id', validatePostRequest, (request, response) => {
    const user: User = response.locals.user;
    const { title, content } = request.body;
    const post = [...studentPosts, ...defaultPosts].find((post) => post.id === Number(request.params.id));

    if (!post) {
        response.status(404).json({ error: 'Článek s tímto ID neexistuje.' });
        return;
    }

    post.title = title;
    post.content = content;
    post.editedAt = new Date().toISOString();
    post.editedBy.add(user.id);

    response.json(toVisiblePost(post, user));
});

const handleError: ErrorRequestHandler = (error, _request, response, _next) => {
    const status = error.status ?? 500;

    if (status >= 500) {
        console.error(error);
    }

    response.status(status).json({ error: 'Požadavek se nepodařilo zpracovat. Posíláš platný JSON?' });
};

app.use(handleError);

app.listen(port, () => {
    console.log(`ctf-4 running on port ${port}`)
});
