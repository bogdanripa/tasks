import type { Priority } from './planning';

export type Kind = 'human' | 'agent';

export type Org = { id: string; slug: string; name: string; role: string };

export type Me = {
  id: string;
  kind: Kind;
  name: string;
  email: string | null;
  avatarUrl: string | null;
  orgs: Org[];
  unread: number;
  timezone?: string | null;
  /** Missing on servers from before the terms of use. */
  termsAccepted?: boolean;
};

export type Item = {
  id: string;
  ref: string;
  number: number;
  type: 'issue' | 'task';
  title: string;
  body?: string;
  status: string;
  position: number;
  assigneeId: string | null;
  assigneeName: string | null;
  assigneeKind: Kind | null;
  parentRef: string | null;
  done: boolean;
  closedAt?: string | null;
  tasksTotal?: number;
  tasksDone?: number;
  linkCount?: number;
  skill?: string | null;
  /** Both are missing on servers from before they existed. */
  priority?: Priority | null;
  dueOn?: string | null;
  working?: boolean;
  workingRun?: string | null;
  startsAt?: string | null;
  blockedBy?: string[] | null;
  createdAt?: string;
  updatedAt?: string;
  createdBy?: string;
  creatorName?: string | null;
  creatorBlocked?: boolean;
};

export type Project = {
  id?: string;
  ref?: string;
  key: string;
  name: string;
  description?: string | null;
  columns: string[];
  orgSlug?: string;
};

export type Member = { id: string; name: string; kind: Kind; role?: string; skills?: string[]; avatarUrl?: string | null };

export type Event = {
  id: string;
  type: string;
  data: any;
  createdAt: string;
  actorName: string;
  actorKind: Kind;
  actorAvatar: string | null;
  itemId?: string | null;
  itemRef?: string;
  itemTitle?: string;
};

export type Link = { id: string; kind: 'triggered' | 'blocks' | 'relates'; outgoing: boolean; ref: string; title: string; status: string; done: boolean };

export type Comment = { id: string; body: string; createdAt: string; authorId: string; authorName: string; authorKind: Kind; authorAvatar: string | null; authorBlocked?: boolean };

export type ItemDetail = {
  item: Item;
  project: Project;
  parent: { ref: string; title: string } | null;
  tasks: Item[];
  links: Link[];
  comments: Comment[];
  history: Event[];
};

export type Notification = {
  id: string | number;
  reason: string;
  readAt: string | null;
  createdAt: string;
  actorId: string;
  actorName: string;
  actorKind: Kind;
  eventType?: string;
  eventData?: any;
  itemRef?: string | null;
  itemType?: 'issue' | 'task';
  itemTitle?: string;
  itemStatus?: string;
};
