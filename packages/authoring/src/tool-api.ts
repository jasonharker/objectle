// The tool pages' side of the authoring server's endpoints (server.ts).
import type { AuthoredObject } from './content-store.ts';
import type { SaveRequest } from './server.ts';
import { loadSourceModel, type SourceModel } from './stage-render.ts';

export async function fetchModel(noun: string): Promise<SourceModel> {
  const response = await fetch(`/authoring/model?noun=${encodeURIComponent(noun)}`);
  if (!response.ok) throw new Error(`the model of ${noun} could not be loaded (${response.status})`);
  return loadSourceModel(await response.arrayBuffer());
}

/** Save an authored object and its rendered assets; returns why they were refused, if they were. */
export async function saveObject(
  object: AuthoredObject,
  { images, model }: { images: Uint8Array[]; model: Uint8Array },
) {
  const request: SaveRequest = { object, images: images.map((image) => image.toBase64()), model: model.toBase64() };
  const response = await fetch('/authoring/save', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(request),
  });
  const result = (await response.json()) as { error?: string; problems: string[] };
  if (!response.ok) throw new Error(result.error);
  return result.problems;
}
