import { createSlice, type PayloadAction } from '@reduxjs/toolkit';
import type { AiDocument, AiModel, AiModelBalance, AiWallet } from '../../types/ai';

/**
 * Jewel AI UI state (services/aiService.ts is its only writer). Only
 * `availability` and `models` are persisted (store/index.ts), so the Jewel AI
 * row shows at once on launch; both are re-read from the server every
 * launch. The wallet is re-read too, threads live in SQLite, and an answer in
 * flight never survives a relaunch.
 *
 * - `availability`: `disabled` when the server answers `ai_disabled` (the
 *   Jewel AI entry is then hidden); `unknown` until the first /ai/models
 *   ever, after that the last answer until the next one.
 * - `active`: the one answer being made, app-wide (the server allows one per
 *   user). `text` grows with each streamed delta.
 * - `threadsVersion`: bumped on every thread/message write, so hooks reading
 *   SQLite know to reload.
 */
export type AiAvailability = 'unknown' | 'enabled' | 'disabled';

export type AiActiveTarget =
  | { kind: 'thread'; threadId: number; messageId: number }
  | { kind: 'sheet'; sheetId: string }
  /** ＠Jewel AI in a 1:1 or group chat: the question waits on this phone until the answer is done. */
  | { kind: 'chat'; roomJid: string; isGroup: boolean; question: string; holdId: string | null };

export interface AiActiveAnswer {
  requestId: string;
  target: AiActiveTarget;
  /** `holding` = chat ask waiting for its hold; `streaming` = answer coming in; `sending` = chat answer being posted. */
  phase: 'holding' | 'streaming' | 'sending';
  /** The model answering, once the server said (meta), or the held one. */
  model: string | null;
  text: string;
  /** Set when the answer became a document: its live state (writing, progress). */
  document: AiDocument | null;
}

interface AiState {
  availability: AiAvailability;
  models: AiModel[];
  wallet: AiWallet | null;
  active: AiActiveAnswer | null;
  threadsVersion: number;
}

const initialState: AiState = {
  availability: 'unknown',
  models: [],
  wallet: null,
  active: null,
  threadsVersion: 0,
};

const aiSlice = createSlice({
  name: 'ai',
  initialState,
  reducers: {
    aiModelsLoaded(state, action: PayloadAction<AiModel[]>) {
      state.availability = 'enabled';
      state.models = action.payload;
    },
    aiDisabled(state) {
      state.availability = 'disabled';
    },
    aiWalletLoaded(state, action: PayloadAction<AiWallet>) {
      state.wallet = action.payload;
    },
    /** `done.balance` / a hold release: the models list only; autoOrder is kept. */
    aiBalanceUpdated(state, action: PayloadAction<AiModelBalance[]>) {
      state.wallet = { models: action.payload, autoOrder: state.wallet?.autoOrder ?? [] };
    },
    aiAnswerStarted(state, action: PayloadAction<Omit<AiActiveAnswer, 'text' | 'document'> & { text?: string }>) {
      state.active = { ...action.payload, text: action.payload.text ?? '', document: null };
    },
    aiAnswerPhase(
      state,
      action: PayloadAction<{ requestId: string; phase: AiActiveAnswer['phase']; holdId?: string; model?: string }>,
    ) {
      const a = state.active;
      if (!a || a.requestId !== action.payload.requestId) return;
      a.phase = action.payload.phase;
      if (action.payload.model) a.model = action.payload.model;
      if (action.payload.holdId && a.target.kind === 'chat') a.target.holdId = action.payload.holdId;
    },
    aiAnswerModel(state, action: PayloadAction<{ requestId: string; model: string }>) {
      if (state.active?.requestId === action.payload.requestId) state.active.model = action.payload.model;
    },
    aiAnswerText(state, action: PayloadAction<{ requestId: string; text: string }>) {
      if (state.active?.requestId === action.payload.requestId) state.active.text = action.payload.text;
    },
    aiAnswerDocument(state, action: PayloadAction<{ requestId: string; document: AiDocument | null }>) {
      if (state.active?.requestId === action.payload.requestId) state.active.document = action.payload.document;
    },
    aiAnswerEnded(state, action: PayloadAction<{ requestId: string }>) {
      if (state.active?.requestId === action.payload.requestId) state.active = null;
    },
    aiThreadsChanged(state) {
      state.threadsVersion += 1;
    },
    aiReset() {
      return initialState;
    },
  },
});

export const {
  aiModelsLoaded,
  aiDisabled,
  aiWalletLoaded,
  aiBalanceUpdated,
  aiAnswerStarted,
  aiAnswerPhase,
  aiAnswerModel,
  aiAnswerText,
  aiAnswerDocument,
  aiAnswerEnded,
  aiThreadsChanged,
  aiReset,
} = aiSlice.actions;
export default aiSlice.reducer;
