import { createHmac } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import fastifyStatic from '@fastify/static';
import Fastify from 'fastify';
import type {
  CreditsResponse,
  Distribution,
  EndOfGame,
  ErrorResponse,
  GameRequest,
  GameResponse,
  GuessRequest,
  GuessVocabularyResponse,
  ModelCredit,
  Result,
  StageAsset,
  WrongGuess,
} from '@objectle/shared';
import { present } from '@objectle/shared';
import { puzzleNumberAt } from '@objectle/shared/calendar';
import { revealStageCount, type Content, type StageAsset as BundledAsset } from './content.ts';
import { feedback } from './feedback.ts';
import { signPlayToken, verifyPlayToken, type Progress } from './play-token.ts';
import type { ResultCounters } from './result-counters.ts';

export { loadContent } from './content.ts';
export type { Content } from './content.ts';
export { memoryResultCounters } from './result-counters.ts';
export type { ResultCounters } from './result-counters.ts';

export interface Dependencies {
  clock: () => Date;
  /** Pacific date of Puzzle Number 1, YYYY-MM-DD. */
  launchDate: string;
  content: Content;
  signingKey: string;
  resultCounters: ResultCounters;
  /** The built client, served from the same origin; omitted in API-only tests. */
  clientDir?: string;
  logger?: boolean;
}

const invalidPlayToken: ErrorResponse = { error: 'The Play Token is not valid.' };

/**
 * The Beat Percentage of a game that ended with a Result, from the
 * Distribution that already counts it: other games with a worse Result, plus
 * half of those with the same one, over all other games; null when there are
 * none. Results are ranked solved at Reveal Stage 1 best, through 6, then failed.
 */
function beatPercentage({ solved, failed }: Distribution, result: Result): number | null {
  const ranked = [...solved, failed];
  const own = result.solved ? result.revealStage - 1 : ranked.length - 1;
  // Never below zero, should the counters have missed the player's own game.
  const others = ranked.map((count, rank) => (rank === own ? Math.max(0, count - 1) : count));
  const total = others.reduce((sum, count) => sum + count, 0);
  if (total === 0) return null;
  const worse = others.slice(own + 1).reduce((sum, count) => sum + count, 0);
  return (100 * (worse + others[own] / 2)) / total;
}

export function buildApp({
  clock,
  launchDate,
  content,
  signingKey,
  resultCounters,
  clientDir,
  logger = false,
}: Dependencies) {
  const app = Fastify({ logger });
  if (clientDir) app.register(fastifyStatic, { root: clientDir });

  const vocabulary = new Set(content.bundle.guessVocabulary.map(({ name }) => name));
  // Sorted, so the order says nothing about which nouns are in the Answer Pool.
  const guessVocabulary: GuessVocabularyResponse = { names: [...vocabulary].sort() };
  const creditByName = new Map(content.bundle.guessVocabulary.map(({ name, credit }) => [name, credit]));
  const modelCredit = (name: string): ModelCredit => ({
    name,
    credit: present(creditByName.get(name), `Credit of "${name}"`),
  });
  // Loading the content checked that every scheduled Puzzle Number and Guess Vocabulary noun has these.
  const dailyObjectOf = (puzzleNumber: number) =>
    present(content.dailyObject(puzzleNumber), `Daily Object of Puzzle Number ${puzzleNumber}`);
  const revealStagesOf = (puzzleNumber: number) =>
    present(content.revealStages(puzzleNumber), `Reveal Stages of Puzzle Number ${puzzleNumber}`);
  const nounOf = (name: string) => present(content.noun(name), `Guess Vocabulary noun "${name}"`);
  const credits: CreditsResponse = { credits: [...vocabulary].sort().map(modelCredit) };

  // A stage asset's public id is a keyed hash of the Puzzle Number and its
  // bytes (ADR-0006): when an Answer Pool object recurs its assets get new
  // URLs, and nobody without the key can name an asset from bytes they kept.
  const assetIdKey = createHmac('sha256', signingKey).update('objectle stage asset ids').digest();
  const publicAssetId = (puzzleNumber: number, { id }: BundledAsset) =>
    createHmac('sha256', assetIdKey).update(`${puzzleNumber} ${id}`).digest('hex');
  const stageAssets = (puzzleNumber: number, assets: BundledAsset[]): StageAsset[] =>
    assets.map((asset) => ({
      url: `/api/stage-assets/${publicAssetId(puzzleNumber, asset)}`,
      mediaType: asset.mediaType,
    }));

  /**
   * The progress a Play Token records, or undefined if it is not valid. A
   * token naming a Guess the current Guess Vocabulary no longer has (content
   * was redeployed since) can never be resumed, so it is not valid either.
   */
  const verify = (playToken: unknown): Progress | undefined => {
    const progress = verifyPlayToken(playToken, signingKey);
    return progress?.guesses.every((guess) => vocabulary.has(guess)) ? progress : undefined;
  };

  /** The active Puzzle Number, or why no game can be played right now. */
  const active = (): { puzzleNumber: number } | { status: number; body: ErrorResponse } => {
    const puzzleNumber = puzzleNumberAt(clock(), launchDate);
    if (puzzleNumber < 1) return { status: 404, body: { error: 'Objectle has not launched yet.' } };
    if (!content.dailyObject(puzzleNumber)) {
      return { status: 503, body: { error: 'No Daily Object is scheduled for today.' } };
    }
    return { puzzleNumber };
  };

  /** The Reveal Stage a game is at and its Result, from the Guesses so far. */
  const play = ({ puzzleNumber, guesses }: Progress): { revealStage: number; result: Result | null } => {
    const solvedAt = guesses.indexOf(dailyObjectOf(puzzleNumber)) + 1;
    if (solvedAt > 0) return { revealStage: solvedAt, result: { solved: true, revealStage: solvedAt } };
    if (guesses.length >= revealStageCount) return { revealStage: revealStageCount, result: { solved: false } };
    return { revealStage: guesses.length + 1, result: null };
  };

  /** Feedback and a Ghost for each wrong Guess. A correct Guess has neither. */
  const wrongGuesses = ({ puzzleNumber, guesses }: Progress): WrongGuess[] => {
    const dailyObject = nounOf(dailyObjectOf(puzzleNumber));
    return guesses
      .filter((guess) => guess !== dailyObject.name)
      .map((guess) => {
        const noun = nounOf(guess);
        return {
          guess,
          feedback: feedback(noun, dailyObject),
          ghost: {
            url: `/api/models/${present(content.modelOf(guess), `model of "${guess}"`).id}`,
            // Rounded, so one Guess does not give away the Daily Object's exact Size.
            relativeSize: Number((noun.size / dailyObject.size).toPrecision(2)),
          },
        };
      });
  };

  /** The end-of-game payload; `counted` is the Distribution the finishing Guess's increment returned, if any. */
  const endOfGame = async (
    { puzzleNumber, guesses }: Progress,
    result: Result,
    counted?: Distribution,
  ): Promise<EndOfGame> => {
    const dailyObject = dailyObjectOf(puzzleNumber);
    const distribution = counted ?? (await resultCounters.distribution(puzzleNumber));
    return {
      dailyObject: modelCredit(dailyObject),
      lastStageAssets: stageAssets(puzzleNumber, revealStagesOf(puzzleNumber)[revealStageCount - 1]),
      ghostCredits: guesses.filter((guess) => guess !== dailyObject).map(modelCredit),
      distribution,
      beatPercentage: beatPercentage(distribution, result),
    };
  };

  const position = async (progress: Progress, counted?: Distribution): Promise<GameResponse> => {
    const { revealStage, result } = play(progress);
    const assets = revealStagesOf(progress.puzzleNumber)[revealStage - 1];
    return {
      playToken: signPlayToken(progress, signingKey),
      puzzleNumber: progress.puzzleNumber,
      revealStage,
      stageAssets: stageAssets(progress.puzzleNumber, assets),
      firstLetter: revealStage === revealStageCount ? dailyObjectOf(progress.puzzleNumber).charAt(0) : null,
      guesses: progress.guesses,
      result,
      wrongGuesses: wrongGuesses(progress),
      endOfGame: result && (await endOfGame(progress, result, counted)),
    };
  };

  const freshGame = (puzzleNumber: number) => position({ puzzleNumber, guesses: [] });

  app.get('/api/guess-vocabulary', () => guessVocabulary);

  app.get('/api/credits', () => credits);

  // Start or resume. A Play Token for any other Puzzle Number gets a fresh game.
  app.post<{ Body: GameRequest | null }>('/api/game', async (request, reply) => {
    const today = active();
    if ('status' in today) return reply.code(today.status).send(today.body);

    const playToken = request.body?.playToken;
    if (playToken === undefined) return freshGame(today.puzzleNumber);
    const progress = verify(playToken);
    if (!progress) return reply.code(400).send(invalidPlayToken);
    return progress.puzzleNumber === today.puzzleNumber ? position(progress) : freshGame(today.puzzleNumber);
  });

  // A Guess is scored only for the active Puzzle Number; a Play Token for any
  // other gets a fresh game, unscored.
  app.post<{ Body: Partial<GuessRequest> | null }>('/api/guess', async (request, reply) => {
    const today = active();
    if ('status' in today) return reply.code(today.status).send(today.body);

    const progress = verify(request.body?.playToken);
    if (!progress) return reply.code(400).send(invalidPlayToken);
    if (progress.puzzleNumber !== today.puzzleNumber) return freshGame(today.puzzleNumber);
    if (play(progress).result) return reply.code(409).send({ error: 'This game has ended.' });

    const guess = request.body?.guess;
    if (typeof guess !== 'string' || !vocabulary.has(guess)) {
      return reply.code(422).send({ error: 'That Guess is not in the Guess Vocabulary.' });
    }
    if (progress.guesses.includes(guess)) {
      return reply.code(422).send({ error: `You already guessed ${guess}; it does not count again.` });
    }
    const next = { puzzleNumber: progress.puzzleNumber, guesses: [...progress.guesses, guess] };
    // The only place a game ends, so each finished game is counted once.
    // Replaying an older Play Token to finish again counts twice (ADR-0001).
    const { result } = play(next);
    const counted = result ? await resultCounters.increment(next.puzzleNumber, result) : undefined;
    return position(next, counted);
  });

  // Asset ids are keyed hashes, so a later Reveal Stage's asset cannot be
  // fetched before a response has named it. A game started just before
  // midnight Pacific keeps its asset URLs after rollover, so the previous
  // Puzzle Number's assets are served too. A later Puzzle Number's never are.
  app.get<{ Params: { id: string } }>('/api/stage-assets/:id', async (request, reply) => {
    const active = puzzleNumberAt(clock(), launchDate);
    const asset = [active, active - 1]
      .flatMap((puzzleNumber) =>
        (content.revealStages(puzzleNumber)?.flat() ?? []).filter(
          (asset) => publicAssetId(puzzleNumber, asset) === request.params.id,
        ),
      )
      .at(0);
    if (!asset) return reply.code(404).send({ error: 'No such stage asset.' });
    return reply.type(asset.mediaType).send(await readFile(asset.file));
  });

  // Ghost models. Any Guess Vocabulary model is served by its content hash,
  // whatever the Daily Object, so neither a URL nor whether it is served says
  // anything about the Daily Object. A URL is only ever named for a wrong Guess.
  app.get<{ Params: { id: string } }>('/api/models/:id', async (request, reply) => {
    const model = content.modelById(request.params.id);
    if (!model) return reply.code(404).send({ error: 'No such model.' });
    return reply.type(model.mediaType).send(await readFile(model.file));
  });

  return app;
}

/**
 * The metrics listener, on its own port and not routed publicly, so players
 * cannot read how much Schedule is left. One gauge (ADR-0008): the Puzzle
 * Numbers the served Schedule covers past the active one, recomputed from the
 * clock on every scrape; before launch it counts from Puzzle Number 1, and
 * once the Schedule has run out it is zero or negative.
 */
export function buildMetricsApp({
  clock,
  launchDate,
  content,
}: Pick<Dependencies, 'clock' | 'launchDate' | 'content'>) {
  const app = Fastify();
  const scheduled = new Set(content.bundle.schedule.map(({ puzzleNumber }) => puzzleNumber));

  app.get('/metrics', async (_request, reply) => {
    // Only the unbroken run from the active Puzzle Number counts: a shortfall
    // can leave holes before a later Pin. With the active one unscheduled, it
    // counts back to the last scheduled one before it, so it goes negative.
    const active = Math.max(1, puzzleNumberAt(clock(), launchDate));
    let end = active;
    if (scheduled.has(end)) while (scheduled.has(end + 1)) end++;
    else while (end > 0 && !scheduled.has(end)) end--;
    const remaining = end - active;
    return reply
      .type('text/plain; version=0.0.4; charset=utf-8')
      .send(
        '# HELP objectle_schedule_remaining_puzzle_numbers Puzzle Numbers the served Schedule covers past the active one.\n' +
          '# TYPE objectle_schedule_remaining_puzzle_numbers gauge\n' +
          `objectle_schedule_remaining_puzzle_numbers ${remaining}\n`,
      );
  });

  return app;
}
