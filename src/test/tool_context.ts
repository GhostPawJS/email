import type { EmailToolContext } from '../tools/tool_metadata.ts';
import type { Attachment, AttachmentMeta } from '../types/attachment.ts';
import type { Folder } from '../types/folder.ts';
import type { Message, MessageDetail } from '../types/message.ts';
import type { SyncResult } from '../types/sync.ts';
import type { Thread } from '../types/thread.ts';

// ─── Mock fixtures ────────────────────────────────────────────────────────────

export const defaultFolder: Folder = {
	id: 1,
	accountId: 1,
	path: 'INBOX',
	delimiter: '/',
	role: 'inbox',
	uidValidity: 1,
	uidNext: 100,
	highestModSeq: 0,
	messageCount: 5,
	unseenCount: 3,
	lastSyncedAt: null,
};

export const defaultMessage: Message = {
	id: 1,
	uid: 42,
	folderId: 1,
	subject: 'Hello',
	flags: [],
	labels: [],
	from: { address: 'alice@example.com' },
	to: [{ address: 'bob@example.com' }],
	cc: [],
	bcc: [],
	replyTo: null,
	date: '2026-01-01T00:00:00Z',
	receivedAt: '2026-01-01T00:00:00Z',
	messageId: '<msg1@local>',
	references: [],
	inReplyTo: null,
	threadId: 'thread-1',
	size: 1000,
	hasAttachments: false,
	bodyStructure: null,
	modSeq: null,
	envelopeFrom: null,
	envelopeTo: [],
};

export const defaultMessageDetail: MessageDetail = {
	...defaultMessage,
	textPlain: 'body text',
	textHtml: null,
	attachments: [],
};

const defaultThread: Thread = {
	threadId: 'thread-1',
	subject: 'Hello thread',
	messages: [{ ...defaultMessage, depth: 0 }],
	participants: [{ address: 'alice@example.com' }],
	messageCount: 1,
	unreadCount: 1,
	lastDate: '2026-01-01T00:00:00Z',
};

const defaultAttachmentMeta: AttachmentMeta = {
	id: 1,
	messageId: 1,
	partPath: '2',
	filename: 'report.pdf',
	mimeType: 'application/pdf',
	size: 5000,
	contentId: null,
	inline: false,
};

const defaultAttachment: Attachment = {
	...defaultAttachmentMeta,
	data: Buffer.from('PDF data'),
};

const defaultSyncResult: SyncResult = {
	folders: [{ path: 'INBOX', newMessages: 3, updatedFlags: 1, expunged: 0, duration: 100 }],
	totalNew: 3,
	totalExpunged: 0,
};

// ─── Mock context builder ─────────────────────────────────────────────────────

export function makeContext(overrides: Partial<EmailToolContext> = {}): EmailToolContext {
	const read = overrides.read ?? {
		folders: () => [defaultFolder],
		folderStatus: () => ({
			messages: 5,
			unseen: 3,
			uidNext: 100,
			uidValidity: 1,
			highestModSeq: null,
		}),
		messages: () => [defaultMessage],
		threads: () => [defaultThread],
		getThread: (_id: string) => defaultThread,
		getMessage: async (_folder: string, _uid: number) => defaultMessageDetail,
		listAttachments: (_folder: string, _uid: number) => [defaultAttachmentMeta],
		getAttachment: async (_folder: string, _uid: number, _partPath: string) => defaultAttachment,
		search: (_query: string) => [defaultMessage],
		stats: () => ({
			folders: [],
			totalMessages: 5,
			totalUnread: 3,
			lastSyncedAt: null,
			storageUsed: 0,
		}),
		getDatabase: () => {
			throw new Error('no db in mock');
		},
	};

	const write = overrides.write ?? {
		markRead: async () => {},
		markUnread: async () => {},
		star: async () => {},
		unstar: async () => {},
		markAnswered: async () => {},
		copyTo: async () => {},
		moveTo: async () => {},
		archive: async () => {},
		trash: async () => {},
		moveToJunk: async () => {},
		markNotJunk: async () => {},
		delete: async () => {},
		addLabels: async () => {},
		removeLabels: async () => {},
		setLabels: async () => {},
		send: async () => ({ messageId: '<sent@local>' }),
		reply: async () => ({ messageId: '<reply@local>' }),
		forward: async () => ({ messageId: '<fwd@local>' }),
		saveDraft: async () => ({ uid: 10 }),
		updateDraft: async () => ({ uid: 11 }),
		sendDraft: async () => ({ messageId: '<draft-sent@local>' }),
		createFolder: async () => {},
		renameFolder: async () => {},
		deleteFolder: async () => {},
		subscribeFolder: async () => {},
		unsubscribeFolder: async () => {},
		exportEml: async () => Buffer.from('raw eml bytes'),
		importEml: async () => ({ uid: 20 }),
	};

	const network = overrides.network ?? {
		connect: async () => {},
		disconnect: async () => {},
		reconnect: async () => {},
		sync: async () => defaultSyncResult,
		watch: async function* () {},
		refreshFolders: async () => [defaultFolder],
		searchRemote: async () => [42, 43],
		fetchBody: async () => ({ textPlain: 'body', textHtml: null }),
		fetchAttachment: async () => defaultAttachment,
	};

	return { read, write, network };
}
