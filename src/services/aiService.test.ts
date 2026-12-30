import type { configureStore } from '@reduxjs/toolkit';
import type aiReducer from '../store/slices/aiSlice';
import { AiRequestError, cancelAiHold, createAiHold, getAiModels } from '../gameserver/aiApi';
import { streamAiChat } from '../gameserver/aiStream';
import * as repo from '../database/aiThreadRepository';
import { getMessagesPage } from '../database/messageRepository';
import { sendTextMessage } from './chatService';
import { forgetDocuments, prefetchDocument } from './aiDocumentService';
import * as aiService from './aiService';
import type { AiChatRequest, AiMessage, AiStreamEvent, AiThread } from '../types/ai';

// A real store with the ai slice and the bits of auth aiService reads.
jest.mock('../store', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { combineReducers: combine, configureStore: configure } = require('@reduxjs/toolkit');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const ai = require('../store/slices/aiSlice').default;
  return {
    store: configure({
      reducer: combine({ ai, auth: (s = { userId: '7', jid: '7@jewelchat.net' }) => s }),
    }),
  };
});
jest.mock('../gameserver/client', () => ({ gameserverClient: {} }));
jest.mock('../gameserver/aiApi', () => {
  const actual = jest.requireActual('../gameserver/aiApi');
  return {
    AiRequestError: actual.AiRequestError,
    getAiModels: jest.fn(),
    getAiWallet: jest.fn(async () => ({ models: [], autoOrder: [] })),
    getAiWalletHistory: jest.fn(),
    createAiHold: jest.fn(),
    cancelAiHold: jest.fn(async () => []),
  };
});
jest.mock('../gameserver/aiStream', () => ({ streamAiChat: jest.fn() }));
jest.mock('../database/aiThreadRepository', () => ({
  createThread: jest.fn(),
  listThreads: jest.fn(async () => []),
  getThread: jest.fn(),
  renameThread: jest.fn(),
  setThreadPinned: jest.fn(),
  setThreadModelChoice: jest.fn(),
  deleteThread: jest.fn(),
  getThreadMessages: jest.fn(),
  insertMessage: jest.fn(),
  finishMessage: jest.fn(),
  deleteMessage: jest.fn(),
  settleInterruptedAnswers: jest.fn(),
}));
jest.mock('../database/messageRepository', () => ({ getMessagesPage: jest.fn() }));
jest.mock('./identityService', () => ({ resolveGroupMemberDisplayName: jest.fn(async () => 'Asha') }));
jest.mock('./chatService', () => ({ sendTextMessage: jest.fn(async () => undefined) }));
jest.mock('./aiDocumentService', () => ({ prefetchDocument: jest.fn(), forgetDocuments: jest.fn() }));

type TestStore = ReturnType<typeof configureStore<{ ai: ReturnType<typeof aiReducer> }>>;
const { store } = jest.requireMock('../store') as { store: TestStore };

const stream = streamAiChat as jest.Mock;
const r = repo as jest.Mocked<typeof repo>;

const THREAD: AiThread = {
  _ID: 1,
  OWNER_USER_ID: '7',
  TITLE: 'New chat',
  MODEL_CHOICE: 'auto',
  IS_PINNED: 0,
  CREATED_TIME: 1,
  UPDATED_TIME: 1,
  LAST_PREVIEW: null,
};

function msg(id: number, role: 'user' | 'assistant', text: string, status: AiMessage['STATUS'] = 'done'): AiMessage {
  return { _ID: id, THREAD_ID: 1, ROLE: role, TEXT: text, MODEL: null, MODEL_CHOICE: 'auto', STATUS: status, ERROR_CODE: null, CREATED_TIME: id };
}

/** A stream that sends these events, then resolves. */
function streams(events: AiStreamEvent[]) {
  stream.mockImplementationOnce(async (_body: AiChatRequest, opts: { onEvent: (e: AiStreamEvent) => void }) => {
    events.forEach((e) => opts.onEvent(e));
  });
}

const META: AiStreamEvent = { type: 'meta', requestId: 'x', model: 'llama', units: 1 };
const DONE: AiStreamEvent = { type: 'done', model: 'llama', spent: 1, balance: [{ key: 'llama', unit: 'answer', units: 9, heldUnits: 0, lots: [] }] };

beforeEach(() => {
  jest.clearAllMocks();
  r.getThread.mockResolvedValue(THREAD);
  r.insertMessage.mockImplementation(async (a) => msg(a.role === 'user' ? 10 : 11, a.role, a.text, a.status));
});

afterEach(() => expect(aiService.isAnswering()).toBe(false));

describe('askInThread', () => {
  it('names the thread, stores both turns and sends the history', async () => {
    r.getThreadMessages.mockResolvedValue([]);
    streams([META, { type: 'delta', t: 'Hello' }, { type: 'delta', t: ' there' }, DONE]);

    await expect(aiService.askInThread(1, '  Write a Diwali wish  ')).resolves.toEqual({ ok: true, text: 'Hello there', model: 'llama' });

    expect(r.renameThread).toHaveBeenCalledWith('7', 1, 'Write a Diwali wish');
    const body = stream.mock.calls[0][0] as AiChatRequest;
    expect(body).toMatchObject({ purpose: 'thread', model: 'auto', messages: [{ role: 'user', content: 'Write a Diwali wish' }] });
    expect(body.requestId).toMatch(/^[A-Za-z0-9]{24}$/);
    expect(r.finishMessage).toHaveBeenCalledWith(expect.objectContaining({ messageId: 11, text: 'Hello there', model: 'llama', status: 'done' }));
    expect(store.getState().ai.active).toBeNull();
  });

  it('leaves failed and stopped answers out of the history', async () => {
    r.getThreadMessages.mockResolvedValue([
      msg(1, 'user', 'Q1'),
      msg(2, 'assistant', 'A1'),
      msg(3, 'user', 'Q2'),
      msg(4, 'assistant', '', 'failed'),
      msg(5, 'assistant', 'half', 'cancelled'),
    ]);
    streams([META, { type: 'delta', t: 'A3' }, DONE]);
    await aiService.askInThread(1, 'Q3');
    expect((stream.mock.calls[0][0] as { messages: unknown }).messages).toEqual([
      { role: 'user', content: 'Q1' },
      { role: 'assistant', content: 'A1' },
      { role: 'user', content: 'Q2' },
      { role: 'user', content: 'Q3' },
    ]);
    expect(r.renameThread).not.toHaveBeenCalled();
  });

  it('stores an out-of-answers refusal on the answer row', async () => {
    r.getThreadMessages.mockResolvedValue([]);
    stream.mockRejectedValueOnce(new AiRequestError(402, 'no_balance', 'none', { model: 'llama', smartModels: ['claude'] }));
    const result = await aiService.askInThread(1, 'Hi');
    expect(aiService.failureOf(result)).toEqual({ kind: 'no_balance', model: 'llama', smartModels: ['claude'] });
    expect(r.finishMessage).toHaveBeenCalledWith(expect.objectContaining({ status: 'failed', errorCode: 'no_balance' }));
  });

  it('keeps what came in when the answer is stopped', async () => {
    r.getThreadMessages.mockResolvedValue([]);
    stream.mockImplementationOnce(async (_b: AiChatRequest, opts: { signal: AbortSignal; onEvent: (e: AiStreamEvent) => void }) => {
      opts.onEvent(META);
      opts.onEvent({ type: 'delta', t: 'Part' });
      aiService.cancelActiveAnswer();
      throw new Error('Aborted');
    });
    await expect(aiService.askInThread(1, 'Hi')).resolves.toEqual({ ok: false, cancelled: true });
    expect(r.finishMessage).toHaveBeenCalledWith(expect.objectContaining({ text: 'Part', status: 'cancelled' }));
  });

  it('maps a server error event', async () => {
    r.getThreadMessages.mockResolvedValue([]);
    streams([META, { type: 'error', code: 'busy', refunded: true }]);
    const result = await aiService.askInThread(1, 'Hi');
    expect(aiService.failureOf(result)).toEqual({ kind: 'busy' });
    expect(r.finishMessage).toHaveBeenCalledWith(expect.objectContaining({ status: 'failed', errorCode: 'busy' }));
  });
});

describe('documents', () => {
  const DOC_ID = '0b1c2d3e-4f50-4a61-8b72-93a4b5c6d7e8';
  const PREFIX = `uploads/aidocs/7/${DOC_ID}/`;
  const HEADER: AiStreamEvent = { type: 'document', kind: 'report', size: 'short', title: 'Six cities', outline: ['Delhi'] };
  const START: AiStreamEvent = { type: 'document_start', docId: DOC_ID, prefix: PREFIX, size: 'short', units: 1 };
  const FINISHED: AiStreamEvent = {
    type: 'document_done',
    docId: DOC_ID,
    prefix: PREFIX,
    status: 'done',
    size: 'short',
    units: 1,
    sections: 3,
    charts: 1,
  };

  it('stores the document on the answer row, shows it live, and fetches the page', async () => {
    r.getThreadMessages.mockResolvedValue([]);
    const seen: (string | undefined)[] = [];
    stream.mockImplementationOnce(async (_b: AiChatRequest, opts: { onEvent: (e: AiStreamEvent) => void }) => {
      for (const e of [META, HEADER, { type: 'delta', t: 'Here it is.' } as AiStreamEvent, START, { type: 'document_progress', section: 1, of: 3 } as AiStreamEvent, FINISHED, DONE]) {
        opts.onEvent(e);
        seen.push(store.getState().ai.active?.document?.status);
      }
    });

    const result = await aiService.askInThread(1, 'Report on cities');
    expect(result).toMatchObject({ ok: true, text: 'Here it is.', document: { status: 'done', prefix: PREFIX } });
    expect(seen).toEqual([undefined, 'writing', 'writing', 'writing', 'writing', 'done', 'done']);
    const stored = r.finishMessage.mock.calls[0][0];
    expect(stored).toMatchObject({ status: 'done', text: 'Here it is.' });
    expect(JSON.parse(stored.document ?? '')).toMatchObject({ title: 'Six cities', sections: 3, charts: 1, units: 1 });
    expect(prefetchDocument).toHaveBeenCalledWith(expect.objectContaining({ docId: DOC_ID }));
  });

  it('keeps a document stopped while being written as unfinished', async () => {
    r.getThreadMessages.mockResolvedValue([]);
    stream.mockImplementationOnce(async (_b: AiChatRequest, opts: { onEvent: (e: AiStreamEvent) => void }) => {
      [META, HEADER, START].forEach((e) => opts.onEvent(e));
      aiService.cancelActiveAnswer();
      throw new Error('Aborted');
    });
    await aiService.askInThread(1, 'Report');
    const stored = r.finishMessage.mock.calls[0][0];
    expect(stored.status).toBe('cancelled');
    expect(JSON.parse(stored.document ?? '')).toMatchObject({ status: 'partial', prefix: PREFIX });
  });

  it('a skipped document leaves a plain answer', async () => {
    r.getThreadMessages.mockResolvedValue([]);
    streams([META, HEADER, { type: 'delta', t: 'Short answer' }, { type: 'document_skipped', needed: 2 }, DONE]);
    expect(await aiService.askInThread(1, 'Report')).toEqual({ ok: true, text: 'Short answer', model: 'llama' });
    expect(r.finishMessage.mock.calls[0][0].document).toBeNull();
  });

  it('tells the model about an earlier document in the history', async () => {
    r.getThreadMessages.mockResolvedValue([
      msg(1, 'user', 'Report'),
      { ...msg(2, 'assistant', 'Here it is.'), DOCUMENT: JSON.stringify({ title: 'Six cities', status: 'done', prefix: PREFIX }) },
    ]);
    streams([META, { type: 'delta', t: 'Sure' }, DONE]);
    await aiService.askInThread(1, 'Shorter please');
    expect((stream.mock.calls[0][0] as { messages: unknown[] }).messages[1]).toEqual({
      role: 'assistant',
      content: 'Here it is.\n\n(You wrote a document: "Six cities".)',
    });
  });

  it('keeps a private ask that became a document in a new Jewel AI chat', async () => {
    r.createThread.mockResolvedValue({ ...THREAD, _ID: 5 });
    streams([META, HEADER, { type: 'delta', t: 'Done.' }, START, FINISHED, DONE]);
    const result = await aiService.askAboutMessage({ quoted: { sender: 'Asha', text: 'Cities?' }, question: 'Make a report' });
    expect(result).toMatchObject({ ok: true, document: { status: 'done' } });
    expect(r.createThread).toHaveBeenCalledWith(expect.objectContaining({ title: 'Six cities' }));
    expect(r.insertMessage.mock.calls.map((c) => c[0].role)).toEqual(['user', 'assistant']);
    expect(r.finishMessage).toHaveBeenCalledWith(expect.objectContaining({ status: 'done', text: 'Done.', document: expect.stringContaining(PREFIX) }));
  });

  it('deleting a chat removes its documents from the phone', async () => {
    r.getThreadMessages.mockResolvedValue([
      { ...msg(2, 'assistant', 'x'), DOCUMENT: JSON.stringify({ title: 'T', status: 'done', prefix: PREFIX }) },
      msg(3, 'assistant', 'y'),
    ]);
    await aiService.deleteThread(1);
    expect(forgetDocuments).toHaveBeenCalledWith([expect.objectContaining({ docId: DOC_ID })]);
  });
});

describe('retryAnswer', () => {
  it('drops the failed row and asks again with the chosen model', async () => {
    r.getThreadMessages.mockResolvedValue([msg(1, 'user', 'Q1'), msg(2, 'assistant', '', 'failed')]);
    streams([META, { type: 'delta', t: 'A' }, DONE]);
    await aiService.retryAnswer(1, 2, 'deepseek');
    expect(r.deleteMessage).toHaveBeenCalledWith(2);
    expect(stream.mock.calls[0][0]).toMatchObject({ model: 'deepseek', messages: [{ role: 'user', content: 'Q1' }] });
  });
});

describe('askInChat', () => {
  const ROOM = 'r1@muclight.jewelchat.net';
  const ASK = { chatRoomJid: ROOM, isGroup: true, text: '@Jewel AI plan the picnic', senderJid: '7@jewelchat.net', senderName: null };

  beforeEach(() => {
    (getMessagesPage as jest.Mock).mockResolvedValue({
      messages: [
        { MSG_TYPE: 0, MSG_TEXT: 'Sunday?', CREATOR_JID: '8@jewelchat.net' },
        { MSG_TYPE: 0, MSG_TEXT: 'Hi all', CREATOR_JID: '7@jewelchat.net' },
      ],
    });
  });

  it('holds, answers, then sends the question and the marked answer in order', async () => {
    (createAiHold as jest.Mock).mockResolvedValue({ holdId: 'h1', model: 'llama' });
    streams([META, { type: 'delta', t: 'Sunday at 11' }, DONE]);

    await expect(aiService.askInChat(ASK)).resolves.toMatchObject({ ok: true });

    expect(createAiHold).toHaveBeenCalledWith(expect.stringMatching(/^[A-Za-z0-9]{24}$/), 'auto', 'group_ask');
    expect(stream.mock.calls[0][0]).toMatchObject({
      purpose: 'group_ask',
      holdId: 'h1',
      question: 'plan the picnic',
      context: { messages: [{ sender: 'You', text: 'Hi all' }, { sender: 'Asha', text: 'Sunday?' }] },
    });
    const sends = (sendTextMessage as jest.Mock).mock.calls.map((c) => c[0]);
    expect(sends).toEqual([
      expect.objectContaining({ chatRoomJid: ROOM, isGroupMsg: true, text: '@Jewel AI plan the picnic' }),
      expect.objectContaining({ chatRoomJid: ROOM, isGroupMsg: true, text: 'Sunday at 11', aiModel: 'llama' }),
    ]);
    expect(sends[0].aiModel).toBeUndefined();
    expect(cancelAiHold).not.toHaveBeenCalled();
  });

  it('in a 1:1 chat, sends the question and the marked answer to the other person', async () => {
    const PEER = '8@jewelchat.net';
    (createAiHold as jest.Mock).mockResolvedValue({ holdId: 'h5', model: 'llama' });
    streams([META, { type: 'delta', t: 'Sunday at 11' }, DONE]);

    await expect(
      aiService.askInChat({ ...ASK, chatRoomJid: PEER, isGroup: false, peerName: 'Ravi' }),
    ).resolves.toMatchObject({ ok: true });

    expect(createAiHold).toHaveBeenCalledWith(expect.any(String), 'auto', 'direct_ask');
    expect(stream.mock.calls[0][0]).toMatchObject({
      purpose: 'direct_ask',
      holdId: 'h5',
      context: { messages: [{ sender: 'You', text: 'Hi all' }, { sender: 'Ravi', text: 'Sunday?' }] },
    });
    const sends = (sendTextMessage as jest.Mock).mock.calls.map((c) => c[0]);
    expect(sends).toEqual([
      expect.objectContaining({ chatRoomJid: PEER, isGroupMsg: false, text: '@Jewel AI plan the picnic' }),
      expect.objectContaining({ chatRoomJid: PEER, isGroupMsg: false, text: 'Sunday at 11', aiModel: 'llama' }),
    ]);
  });

  it('a 1:1 ask falls back to group_ask on a server without direct_ask', async () => {
    (createAiHold as jest.Mock)
      .mockRejectedValueOnce(new AiRequestError(400, 'bad_purpose', 'Holds are only for group asks'))
      .mockResolvedValueOnce({ holdId: 'h6', model: 'llama' });
    streams([META, { type: 'delta', t: 'Sunday' }, DONE]);

    await expect(
      aiService.askInChat({ ...ASK, chatRoomJid: '8@jewelchat.net', isGroup: false, peerName: 'Ravi' }),
    ).resolves.toMatchObject({ ok: true });

    expect((createAiHold as jest.Mock).mock.calls.map((c) => c[2])).toEqual(['direct_ask', 'group_ask']);
    expect(stream.mock.calls[0][0]).toMatchObject({ purpose: 'group_ask', holdId: 'h6' });
    expect(sendTextMessage).toHaveBeenCalledTimes(2);
  });

  it('a group ask never retries a refused hold', async () => {
    (createAiHold as jest.Mock).mockRejectedValueOnce(new AiRequestError(400, 'bad_purpose', 'no'));
    const result = await aiService.askInChat(ASK);
    expect(aiService.failureOf(result)).toBeTruthy();
    expect(createAiHold).toHaveBeenCalledTimes(1);
    expect(sendTextMessage).not.toHaveBeenCalled();
  });

  it('sends nothing when the hold is refused for no answers', async () => {
    (createAiHold as jest.Mock).mockRejectedValue(new AiRequestError(402, 'no_balance', 'none', { model: 'auto', smartModels: [] }));
    const result = await aiService.askInChat(ASK);
    expect(aiService.failureOf(result)).toMatchObject({ kind: 'no_balance' });
    expect(stream).not.toHaveBeenCalled();
    expect(sendTextMessage).not.toHaveBeenCalled();
  });

  it('cancelling before the answer starts sends nothing and gives the hold back', async () => {
    (createAiHold as jest.Mock).mockResolvedValue({ holdId: 'h2', model: 'llama' });
    stream.mockImplementationOnce(async () => {
      aiService.cancelActiveAnswer();
      throw new Error('Aborted');
    });
    await expect(aiService.askInChat(ASK)).resolves.toEqual({ ok: false, cancelled: true });
    expect(sendTextMessage).not.toHaveBeenCalled();
    expect(cancelAiHold).toHaveBeenCalledWith('h2');
  });

  it('a failure after the answer started sends nothing and leaves the hold to the server', async () => {
    (createAiHold as jest.Mock).mockResolvedValue({ holdId: 'h3', model: 'llama' });
    streams([META, { type: 'error', code: 'model_unavailable', refunded: true }]);
    const result = await aiService.askInChat(ASK);
    expect(aiService.failureOf(result)).toEqual({ kind: 'resting' });
    expect(sendTextMessage).not.toHaveBeenCalled();
    expect(cancelAiHold).not.toHaveBeenCalled();
  });

  it('backgrounding the app cancels a chat ask', async () => {
    (createAiHold as jest.Mock).mockResolvedValue({ holdId: 'h4', model: 'llama' });
    stream.mockImplementationOnce(async () => {
      aiService.handleAppBackground();
      throw new Error('Aborted');
    });
    await expect(aiService.askInChat(ASK)).resolves.toEqual({ ok: false, cancelled: true });
    expect(sendTextMessage).not.toHaveBeenCalled();
  });
});

describe('one answer at a time', () => {
  it('refuses a second ask while one is running', async () => {
    r.getThreadMessages.mockResolvedValue([]);
    let release: () => void = () => undefined;
    stream.mockImplementationOnce(
      (_b: AiChatRequest, opts: { onEvent: (e: AiStreamEvent) => void }) =>
        new Promise<void>((resolve) => {
          release = () => {
            opts.onEvent(META);
            opts.onEvent({ type: 'delta', t: 'x' });
            opts.onEvent(DONE);
            resolve();
          };
        }),
    );
    const first = aiService.askInThread(1, 'one');
    await new Promise((res) => setTimeout(res, 0));
    await expect(aiService.askAboutMessage({ quoted: { sender: 'A', text: 'b' }, question: 'q' })).resolves.toEqual({
      ok: false,
      failure: { kind: 'in_flight' },
    });
    release();
    await first;
  });
});

describe('private ask and catch-up', () => {
  it('sends the quoted message and context', async () => {
    streams([META, { type: 'delta', t: 'Hola' }, DONE]);
    await aiService.askAboutMessage({ quoted: { sender: 'Asha', text: 'Hello' }, question: 'Translate', context: [{ sender: 'You', text: 'Hi' }] });
    expect(stream.mock.calls[0][0]).toMatchObject({
      purpose: 'private_ask',
      question: 'Translate',
      context: { quoted: { sender: 'Asha', text: 'Hello' }, messages: [{ sender: 'You', text: 'Hi' }] },
    });
  });

  it('a catch-up may have no question', async () => {
    streams([META, { type: 'delta', t: 'Summary' }, DONE]);
    await aiService.catchUp({ messages: [{ sender: 'Asha', text: 'x' }] });
    const body = stream.mock.calls[0][0];
    expect(body).toMatchObject({ purpose: 'catch_up', context: { messages: [{ sender: 'Asha', text: 'x' }] } });
    expect(body).not.toHaveProperty('question');
  });
});

describe('refreshAiCatalog', () => {
  it('turns Jewel AI on with the models', async () => {
    (getAiModels as jest.Mock).mockResolvedValue([{ key: 'llama', name: 'Llama', maker: 'Meta', kind: 'chat', tier: 'fast', unit: 'answer', available: true }]);
    await aiService.refreshAiCatalog();
    expect(store.getState().ai.availability).toBe('enabled');
  });

  it('hides Jewel AI when the server has it off', async () => {
    (getAiModels as jest.Mock).mockRejectedValue(new AiRequestError(503, 'ai_disabled', 'off'));
    await aiService.refreshAiCatalog();
    expect(store.getState().ai.availability).toBe('disabled');
  });
});

describe('wording helpers', () => {
  it('names the cost only in answers', () => {
    expect(aiService.costLabel('llama')).toBe('uses 1 Llama answer');
    expect(aiService.costLabel(null)).toBe('uses 1 answer');
    expect(aiService.answersLabel(1)).toBe('1 answer');
    expect(aiService.answersLabel(155)).toBe('155 answers');
  });

  it('picks the next Auto model by spend order', () => {
    const wallet = {
      autoOrder: ['llama', 'deepseek'],
      models: [
        { key: 'llama', unit: 'answer', units: 0, heldUnits: 0, lots: [] },
        { key: 'deepseek', unit: 'answer', units: 4, heldUnits: 0, lots: [] },
      ],
    };
    expect(aiService.autoNextModel(wallet)).toBe('deepseek');
    expect(aiService.modelForChoice(wallet, 'llama')).toBeNull();
  });

  it('strips and detects the mention', () => {
    expect(aiService.hasJewelAiMention('hey @jewel ai what time')).toBe(true);
    expect(aiService.stripJewelAiMention('@Jewel AI  what time?')).toBe('what time?');
  });

  it('shortens long titles', () => {
    expect(aiService.titleFromQuestion('a'.repeat(80))).toHaveLength(48);
  });
});
