import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  CheckCheck,
  FileText,
  Loader2,
  MessageCircle,
  Paperclip,
  Search,
  Send,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { dataService } from '../services/dataService';
import { usePermissions } from '../context/PermissionContext';
import { useI18n } from '../context/I18nContext';
import type { ChatConversation, ChatMessage, ChatPerson } from '../types';

const MAX_FILE_BYTES = 15 * 1024 * 1024;
const ALLOWED_EXT = new Set([
  'jpg', 'jpeg', 'png', 'webp', 'gif', 'pdf', 'txt', 'csv', 'zip',
  'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'mp3', 'm4a', 'wav', 'mp4', 'webm',
]);

function currentUser(): { id: string; role: string } {
  try {
    const raw = localStorage.getItem('user');
    if (!raw) return { id: '', role: '' };
    const parsed = JSON.parse(raw) as { id?: string; role?: string };
    return { id: String(parsed.id || ''), role: String(parsed.role || '') };
  } catch {
    return { id: '', role: '' };
  }
}

function errorMessage(err: unknown, fallback: string): string {
  const message = (err as { response?: { data?: { message?: string } } })?.response?.data?.message;
  return message || fallback;
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).slice(0, 2);
  return parts.map((part) => part.charAt(0).toUpperCase()).join('') || '?';
}

function formatClock(iso: string): string {
  return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function dayKey(iso: string): string {
  const date = new Date(iso);
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}

function formatBytes(size: number): string {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(0)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

function publishUnread(count: number) {
  window.dispatchEvent(new CustomEvent('chat-unread-changed', { detail: count }));
}

export default function Chat() {
  const { t } = useI18n();
  const { canCreate } = usePermissions();
  const canSend = canCreate('chat');
  const me = useMemo(() => currentUser(), []);
  const [conversations, setConversations] = useState<ChatConversation[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [otherReadAt, setOtherReadAt] = useState<string | null>(null);
  const [listQuery, setListQuery] = useState('');
  const [picking, setPicking] = useState(false);
  const [peopleQuery, setPeopleQuery] = useState('');
  const [people, setPeople] = useState<ChatPerson[]>([]);
  const [peopleLoading, setPeopleLoading] = useState(false);
  const [draft, setDraft] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [sending, setSending] = useState(false);
  const [loadingList, setLoadingList] = useState(true);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const stickRef = useRef(true);
  const fileRef = useRef<HTMLInputElement>(null);
  const activeIdRef = useRef<string | null>(null);
  const latestRef = useRef<string | null>(null);

  const active = conversations.find((item) => item.id === activeId) ?? null;

  const formatPreview = useCallback((preview: string | null) => {
    if (!preview) return t('pages.chat.noMessage');
    if (preview === '[[photo]]') return t('pages.chat.photo');
    if (preview === '[[video]]') return t('pages.chat.video');
    if (preview === '[[audio]]') return t('pages.chat.audio');
    if (preview.startsWith('[[file:') && preview.endsWith(']]')) {
      return `${t('pages.chat.file')}: ${preview.slice(7, -2)}`;
    }
    return preview;
  }, [t]);

  const formatDay = useCallback((iso: string) => {
    const date = new Date(iso);
    const today = new Date();
    const yesterday = new Date();
    yesterday.setDate(today.getDate() - 1);
    if (date.toDateString() === today.toDateString()) return t('pages.chat.today');
    if (date.toDateString() === yesterday.toDateString()) return t('pages.chat.yesterday');
    return date.toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' });
  }, [t]);

  const formatListTime = useCallback((iso: string | null) => {
    if (!iso) return '';
    const date = new Date(iso);
    const today = new Date();
    if (date.toDateString() === today.toDateString()) return formatClock(iso);
    return formatDay(iso);
  }, [formatDay]);

  const refreshUnread = useCallback(async () => {
    try {
      publishUnread(await dataService.fetchChatUnread());
    } catch {
      /* sidebar badge is optional */
    }
  }, []);

  const loadConversations = useCallback(async () => {
    const rows = await dataService.fetchChatConversations();
    setConversations(rows);
    setLoadingList(false);
  }, []);

  const loadMessages = useCallback(async (conversationId: string, after?: string) => {
    const page = await dataService.fetchChatMessages(conversationId, after);
    if (activeIdRef.current !== conversationId) return;
    setOtherReadAt(page.otherLastReadAt);
    setMessages((prev) => {
      if (!after) return page.messages;
      const byId = new Map<string, ChatMessage>(prev.map((item) => [item.id, item]));
      for (const item of page.messages) byId.set(item.id, item);
      return [...byId.values()].sort((a, b) => a.createdOn.localeCompare(b.createdOn));
    });
    const last = page.messages[page.messages.length - 1];
    if (last) latestRef.current = last.createdOn;
  }, []);

  useEffect(() => {
    activeIdRef.current = activeId;
  }, [activeId]);

  useEffect(() => {
    let cancelled = false;
    loadConversations().catch((err) => {
      if (!cancelled) toast.error(errorMessage(err, t('pages.chat.failed')));
    });
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'hidden') return;
      loadConversations().catch(() => undefined);
    }, 5000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [loadConversations, t]);

  useEffect(() => {
    if (!activeId) return;
    let cancelled = false;
    stickRef.current = true;
    latestRef.current = null;
    setLoadingMessages(true);
    setMessages([]);
    loadMessages(activeId)
      .then(() => dataService.markChatRead(activeId))
      .then(() => {
        if (cancelled) return;
        setConversations((prev) => prev.map((item) => (
          item.id === activeId ? { ...item, unreadCount: 0 } : item
        )));
        return refreshUnread();
      })
      .catch((err) => {
        if (!cancelled) toast.error(errorMessage(err, t('pages.chat.failed')));
      })
      .finally(() => {
        if (!cancelled) setLoadingMessages(false);
      });

    const timer = window.setInterval(() => {
      if (document.visibilityState === 'hidden' || !activeIdRef.current) return;
      const cursor = latestRef.current ?? undefined;
      loadMessages(activeIdRef.current, cursor)
        .then(() => dataService.markChatRead(activeIdRef.current as string))
        .catch(() => undefined);
    }, 3000);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [activeId, loadMessages, refreshUnread, t]);

  useEffect(() => {
    if (!picking) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      setPeopleLoading(true);
      dataService.fetchChatPeople(peopleQuery.trim())
        .then((rows) => {
          if (!cancelled) setPeople(rows);
        })
        .catch((err) => {
          if (!cancelled) toast.error(errorMessage(err, t('pages.chat.failed')));
        })
        .finally(() => {
          if (!cancelled) setPeopleLoading(false);
        });
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [picking, peopleQuery, t]);

  useEffect(() => {
    const el = scrollerRef.current;
    if (!el || !stickRef.current) return;
    el.scrollTop = el.scrollHeight;
  }, [messages, loadingMessages, activeId]);

  const filtered = conversations.filter((item) => {
    const q = listQuery.trim().toLowerCase();
    if (!q) return true;
    return item.otherUser.fullName.toLowerCase().includes(q)
      || item.otherUser.username.toLowerCase().includes(q)
      || formatPreview(item.lastMessagePreview).toLowerCase().includes(q);
  });

  const openPerson = async (person: ChatPerson) => {
    try {
      const conversation = await dataService.openChat(person.id);
      setConversations((prev) => {
        const rest = prev.filter((item) => item.id !== conversation.id);
        return [conversation, ...rest];
      });
      setPicking(false);
      setPeopleQuery('');
      setActiveId(conversation.id);
    } catch (err) {
      toast.error(errorMessage(err, t('pages.chat.failed')));
    }
  };

  const chooseFile = (next: File | null) => {
    if (!next) {
      setFile(null);
      return;
    }
    const ext = next.name.split('.').pop()?.toLowerCase() || '';
    if (!ALLOWED_EXT.has(ext)) {
      toast.error(t('pages.chat.badType'));
      return;
    }
    if (next.size > MAX_FILE_BYTES) {
      toast.error(t('pages.chat.tooLarge'));
      return;
    }
    setFile(next);
  };

  const send = async () => {
    if (!activeId || sending || !canSend) return;
    const text = draft.trim();
    if (!text && !file) {
      toast.error(t('pages.chat.emptySend'));
      return;
    }
    setSending(true);
    try {
      const message = await dataService.sendChatMessage(activeId, text, file ?? undefined);
      latestRef.current = message.createdOn;
      stickRef.current = true;
      setMessages((prev) => prev.some((item) => item.id === message.id) ? prev : [...prev, message]);
      setDraft('');
      setFile(null);
      if (fileRef.current) fileRef.current.value = '';
      const preview = text || (file ? `[[file:${file.name}]]` : '');
      const image = file?.type.startsWith('image/');
      const video = file?.type.startsWith('video/');
      const audio = file?.type.startsWith('audio/');
      const nextPreview = text
        ? text.slice(0, 180)
        : image ? '[[photo]]' : video ? '[[video]]' : audio ? '[[audio]]' : preview;
      setConversations((prev) => {
        const updated = prev.map((item) => item.id === activeId
          ? { ...item, lastMessagePreview: nextPreview, lastMessageAt: message.createdOn, unreadCount: 0 }
          : item);
        return updated.sort((a, b) => String(b.lastMessageAt || '').localeCompare(String(a.lastMessageAt || '')));
      });
    } catch (err) {
      toast.error(errorMessage(err, t('pages.chat.failed')));
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="flex-1 min-h-0 flex overflow-hidden bg-[#efeae2] dark:bg-[#0b141a]">
      <aside className={`${active ? 'hidden md:flex' : 'flex'} w-full md:w-[340px] lg:w-[380px] shrink-0 flex-col bg-white dark:bg-[#111b21] border-e border-black/5 dark:border-white/10`}>
        <div className="px-4 pt-4 pb-3 bg-[#f0f2f5] dark:bg-[#202c33]">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-lg font-bold text-slate-900 dark:text-white">{t('pages.chat.title')}</h2>
            <button
              type="button"
              onClick={() => setPicking((open) => !open)}
              className="h-9 px-3 rounded-full bg-primary text-white text-xs font-bold inline-flex items-center gap-1.5 hover:brightness-110"
            >
              {picking ? <X className="w-3.5 h-3.5" /> : <MessageCircle className="w-3.5 h-3.5" />}
              {picking ? t('pages.chat.close') : t('pages.chat.newChat')}
            </button>
          </div>
          <label className="mt-3 flex items-center gap-2 h-10 px-3 rounded-full bg-white dark:bg-[#2a3942] text-slate-500">
            <Search className="w-4 h-4 shrink-0" />
            <input
              value={picking ? peopleQuery : listQuery}
              onChange={(event) => picking ? setPeopleQuery(event.target.value) : setListQuery(event.target.value)}
              placeholder={picking ? t('pages.chat.searchPeople') : t('pages.chat.search')}
              className="flex-1 bg-transparent text-sm text-slate-800 dark:text-slate-100 outline-none placeholder:text-slate-400"
            />
          </label>
        </div>

        <div className="flex-1 overflow-y-auto">
          {picking ? (
            <div>
              <p className="px-4 py-2 text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                {me.role === 'Student' ? t('pages.chat.studentHint') : t('pages.chat.staffHint')}
              </p>
              {peopleLoading && <p className="px-4 py-6 text-sm text-slate-400">{t('app.loading')}</p>}
              {!peopleLoading && people.length === 0 && (
                <p className="px-4 py-6 text-sm text-slate-400">{t('pages.chat.noPeople')}</p>
              )}
              {people.map((person) => (
                <button
                  key={person.id}
                  type="button"
                  onClick={() => openPerson(person)}
                  className="w-full flex items-center gap-3 px-4 py-3 text-start hover:bg-black/5 dark:hover:bg-white/5"
                >
                  <Avatar name={person.fullName} />
                  <span className="min-w-0">
                    <span className="block text-sm font-semibold text-slate-900 dark:text-white truncate">{person.fullName}</span>
                    <span className="block text-xs text-slate-500 truncate">{person.role} · {person.username}</span>
                  </span>
                </button>
              ))}
            </div>
          ) : loadingList ? (
            <p className="px-4 py-6 text-sm text-slate-400">{t('app.loading')}</p>
          ) : filtered.length === 0 ? (
            <div className="px-6 py-12 text-center">
              <MessageCircle className="w-10 h-10 mx-auto text-primary/70" />
              <p className="mt-3 font-semibold text-slate-800 dark:text-slate-100">{t('pages.chat.noChats')}</p>
              <p className="mt-1 text-sm text-slate-500">{t('pages.chat.noChatsHint')}</p>
            </div>
          ) : filtered.map((item) => {
            const selected = item.id === activeId;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveId(item.id)}
                className={`w-full flex items-center gap-3 px-4 py-3 text-start border-b border-black/5 dark:border-white/5 ${selected ? 'bg-[#f0f2f5] dark:bg-[#2a3942]' : 'hover:bg-black/[0.03] dark:hover:bg-white/5'}`}
              >
                <Avatar name={item.otherUser.fullName} />
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline justify-between gap-2">
                    <span className="text-sm font-semibold text-slate-900 dark:text-white truncate">{item.otherUser.fullName}</span>
                    <span className={`text-[11px] shrink-0 ${item.unreadCount ? 'text-primary font-bold' : 'text-slate-400'}`}>
                      {formatListTime(item.lastMessageAt)}
                    </span>
                  </span>
                  <span className="mt-0.5 flex items-center justify-between gap-2">
                    <span className="text-xs text-slate-500 truncate">{formatPreview(item.lastMessagePreview)}</span>
                    {item.unreadCount > 0 && (
                      <span className="min-w-5 h-5 px-1.5 rounded-full bg-primary text-white text-[10px] font-bold inline-flex items-center justify-center">
                        {item.unreadCount > 99 ? '99+' : item.unreadCount}
                      </span>
                    )}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      </aside>

      <section className={`${active ? 'flex' : 'hidden md:flex'} flex-1 min-w-0 min-h-0 flex-col`}>
        {!active ? (
          <div className="flex-1 flex flex-col items-center justify-center text-center px-8 bg-[#f8f4ee] dark:bg-[#0b141a]">
            <div className="w-20 h-20 rounded-full bg-primary/10 text-primary flex items-center justify-center">
              <MessageCircle className="w-10 h-10" />
            </div>
            <h3 className="mt-4 text-xl font-bold text-slate-800 dark:text-white">{t('pages.chat.selectChat')}</h3>
            <p className="mt-2 max-w-sm text-sm text-slate-500">{t('pages.chat.noChatsHint')}</p>
          </div>
        ) : (
          <>
            <header className="h-14 px-3 flex items-center gap-3 bg-[#f0f2f5] dark:bg-[#202c33] border-b border-black/5 dark:border-white/10 shrink-0">
              <button
                type="button"
                className="md:hidden p-2 rounded-full hover:bg-black/5 dark:hover:bg-white/10"
                onClick={() => setActiveId(null)}
                aria-label={t('pages.chat.back')}
              >
                <ArrowLeft className="w-5 h-5" />
              </button>
              <Avatar name={active.otherUser.fullName} />
              <div className="min-w-0">
                <p className="text-sm font-bold text-slate-900 dark:text-white truncate">{active.otherUser.fullName}</p>
                <p className="text-[11px] text-slate-500 truncate">{active.otherUser.role} · {active.otherUser.username}</p>
              </div>
            </header>

            <div
              ref={scrollerRef}
              onScroll={() => {
                const el = scrollerRef.current;
                if (!el) return;
                stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 90;
              }}
              onDragOver={(event) => event.preventDefault()}
              onDrop={(event) => {
                event.preventDefault();
                const dropped = event.dataTransfer.files?.[0];
                if (dropped) chooseFile(dropped);
              }}
              className="flex-1 min-h-0 overflow-y-auto flex flex-col chat-wallpaper"
            >
              <div className="mt-auto px-3 py-4 sm:px-6">
              {loadingMessages && <p className="text-center text-sm text-slate-500">{t('app.loading')}</p>}
              {messages.map((message, index) => {
                const mine = message.senderId === me.id;
                const showDay = index === 0 || dayKey(message.createdOn) !== dayKey(messages[index - 1].createdOn);
                const read = Boolean(otherReadAt && new Date(otherReadAt).getTime() >= new Date(message.createdOn).getTime());
                return (
                  <div key={message.id}>
                    {showDay && (
                      <div className="flex justify-center my-3">
                        <span className="px-3 py-1 rounded-lg bg-white/80 dark:bg-[#182229] text-[11px] font-semibold text-slate-500 shadow-sm">
                          {formatDay(message.createdOn)}
                        </span>
                      </div>
                    )}
                    <div className={`flex mb-1.5 ${mine ? 'justify-end' : 'justify-start'}`}>
                      <div className={`max-w-[min(78%,28rem)] rounded-lg px-2.5 py-1.5 shadow-sm ${mine ? 'bg-[#d9fdd3] dark:bg-[#005c4b] rounded-ee-none' : 'bg-white dark:bg-[#202c33] rounded-es-none'}`}>
                        {message.attachments.map((attachment) => (
                          <div key={attachment.id}>
                            <AttachmentView id={attachment.id} name={attachment.fileName} mime={attachment.mimeType} size={attachment.fileSize} downloadLabel={t('pages.chat.download')} />
                          </div>
                        ))}
                        {message.body && (
                          <p className="text-[14.5px] leading-snug whitespace-pre-wrap break-words text-slate-900 dark:text-[#e9edef] px-0.5">
                            {message.body}
                          </p>
                        )}
                        <p className={`mt-0.5 flex items-center gap-1 text-[10px] ${mine ? 'justify-end text-slate-500 dark:text-[#ffffff99]' : 'text-slate-400'}`}>
                          <span>{formatClock(message.createdOn)}</span>
                          {mine && (read
                            ? <CheckCheck className="w-3.5 h-3.5 text-[#53bdeb]" />
                            : <Check className="w-3.5 h-3.5" />)}
                        </p>
                      </div>
                    </div>
                  </div>
                );
              })}
              </div>
            </div>

            {canSend ? (
              <footer className="px-3 py-2 bg-[#f0f2f5] dark:bg-[#202c33] shrink-0">
                {file && (
                  <div className="mb-2 inline-flex items-center gap-2 max-w-full px-3 py-1.5 rounded-full bg-white dark:bg-[#2a3942] text-xs text-slate-700 dark:text-slate-100">
                    <Paperclip className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">{file.name}</span>
                    <button type="button" onClick={() => chooseFile(null)} aria-label={t('pages.chat.removeFile')}>
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
                <div className="flex items-end gap-2">
                  <input
                    ref={fileRef}
                    type="file"
                    className="hidden"
                    accept=".jpg,.jpeg,.png,.webp,.gif,.pdf,.txt,.csv,.zip,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.mp3,.m4a,.wav,.mp4,.webm"
                    onChange={(event) => chooseFile(event.target.files?.[0] ?? null)}
                  />
                  <button
                    type="button"
                    onClick={() => fileRef.current?.click()}
                    className="h-11 w-11 shrink-0 rounded-full text-slate-500 hover:bg-black/5 dark:hover:bg-white/10 inline-flex items-center justify-center"
                    aria-label={t('pages.chat.attach')}
                  >
                    <Paperclip className="w-5 h-5" />
                  </button>
                  <textarea
                    value={draft}
                    rows={1}
                    placeholder={t('pages.chat.placeholder')}
                    onChange={(event) => setDraft(event.target.value)}
                    onPaste={(event) => {
                      const pasted = event.clipboardData.files?.[0];
                      if (pasted) {
                        event.preventDefault();
                        chooseFile(pasted);
                      }
                    }}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' && !event.shiftKey) {
                        event.preventDefault();
                        send();
                      }
                    }}
                    className="flex-1 max-h-32 min-h-11 resize-none rounded-3xl bg-white dark:bg-[#2a3942] px-4 py-3 text-sm text-slate-900 dark:text-white outline-none placeholder:text-slate-400"
                  />
                  <button
                    type="button"
                    onClick={send}
                    disabled={sending || (!draft.trim() && !file)}
                    className="h-11 w-11 shrink-0 rounded-full bg-primary text-white inline-flex items-center justify-center disabled:opacity-40"
                    aria-label={t('pages.chat.send')}
                  >
                    {sending ? <Loader2 className="w-5 h-5 animate-spin" /> : <Send className="w-5 h-5" />}
                  </button>
                </div>
              </footer>
            ) : (
              <footer className="px-4 py-3 text-center text-sm text-slate-500 bg-[#f0f2f5] dark:bg-[#202c33]">
                {t('pages.chat.readOnly')}
              </footer>
            )}
          </>
        )}
      </section>
    </div>
  );
}

function Avatar({ name }: { name: string }) {
  return (
    <span className="w-11 h-11 shrink-0 rounded-full bg-primary/15 text-primary font-bold text-sm inline-flex items-center justify-center">
      {initials(name)}
    </span>
  );
}

function AttachmentView({
  id,
  name,
  mime,
  size,
  downloadLabel,
}: {
  id: string;
  name: string;
  mime: string;
  size: number;
  downloadLabel: string;
}) {
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    let objectUrl: string | null = null;
    let cancelled = false;
    const visual = mime.startsWith('image/') || mime.startsWith('audio/') || mime.startsWith('video/');
    if (!visual) return undefined;
    dataService.fetchChatAttachmentBlob(id).then((blob) => {
      if (cancelled) return;
      objectUrl = URL.createObjectURL(blob);
      setUrl(objectUrl);
    }).catch(() => undefined);
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [id, mime]);

  const download = async () => {
    const blob = await dataService.fetchChatAttachmentBlob(id);
    const objectUrl = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = objectUrl;
    link.download = name;
    link.click();
    URL.revokeObjectURL(objectUrl);
  };

  if (mime.startsWith('image/')) {
    return url
      ? <img src={url} alt={name} className="mb-1 max-h-64 max-w-full rounded-md object-cover" />
      : <div className="mb-1 h-32 w-48 rounded-md bg-black/10 animate-pulse" />;
  }
  if (mime.startsWith('audio/') && url) {
    return <audio controls src={url} className="mb-1 max-w-full" />;
  }
  if (mime.startsWith('video/') && url) {
    return <video controls src={url} className="mb-1 max-h-64 max-w-full rounded-md" />;
  }

  return (
    <button
      type="button"
      onClick={download}
      className="mb-1 w-full flex items-center gap-2 rounded-md bg-black/5 dark:bg-black/20 px-2 py-2 text-start"
    >
      <FileText className="w-5 h-5 shrink-0 text-primary" />
      <span className="min-w-0">
        <span className="block text-xs font-semibold truncate text-slate-800 dark:text-white">{name}</span>
        <span className="block text-[10px] text-slate-500">{formatBytes(size)} · {downloadLabel}</span>
      </span>
    </button>
  );
}
