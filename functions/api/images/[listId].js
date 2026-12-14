// functions/api/images/[listId].js
// Handles GET (serve), POST (upload), DELETE (remove) for meal plan images
// Requires R2 binding: IMAGES_BUCKET
// Requires KV binding: OURSHOP_KV
import { getList, saveList } from '../_db.js';

const MAX_SIZE = 5 * 1024 * 1024; // 5MB limit

// GET /api/images/:listId — serve the image from R2
export async function onRequestGet({ params, env }) {
  if (!env.IMAGES_BUCKET) {
    return Response.json({ error: 'IMAGES_BUCKET not bound' }, { status: 503 });
  }
  const { listId } = params;
  try {
    const obj = await env.IMAGES_BUCKET.get(`meal-plan/${listId}.jpg`);
    if (!obj) {
      return new Response('Image not found', { status: 404 });
    }
    const headers = new Headers({
      'Content-Type': obj.httpMetadata?.contentType || 'image/jpeg',
      'Cache-Control': 'public, max-age=3600',
    });
    if (obj.httpEtag) headers.set('ETag', obj.httpEtag);
    return new Response(obj.body, { headers });
  } catch (err) {
    return Response.json({ error: 'Failed to fetch image', detail: err.message }, { status: 500 });
  }
}

// POST /api/images/:listId — upload image to R2, store URL on list in KV atomically
export async function onRequestPost({ params, request, env }) {
  if (!env.IMAGES_BUCKET) {
    return Response.json({ error: 'IMAGES_BUCKET not bound' }, { status: 503 });
  }
  const { listId } = params;
  try {
    const contentType = request.headers.get('Content-Type') || '';
    if (!contentType.startsWith('image/')) {
      return Response.json({ error: 'Content-Type must be an image' }, { status: 400 });
    }

    const imageData = await request.arrayBuffer();
    if (imageData.byteLength === 0) {
      return Response.json({ error: 'Empty image payload' }, { status: 400 });
    }
    if (imageData.byteLength > MAX_SIZE) {
      return Response.json({ error: 'Image too large (max 5MB)' }, { status: 413 });
    }

    // Store in R2
    const key = `meal-plan/${listId}.jpg`;
    await env.IMAGES_BUCKET.put(key, imageData, {
      httpMetadata: { contentType: contentType.split(';')[0] || 'image/jpeg' },
    });

    // Update list in KV with image URL atomically
    const imageUrl = `/api/images/${listId}`;
    const updatedAt = Date.now();
    const list = await getList(env, listId);
    if (list) {
      list.mealPlanUrl = imageUrl;
      list.mealPlanUpdatedAt = updatedAt;
      await saveList(env, list, { role: 'editor' });
    }

    return Response.json({ ok: true, url: imageUrl, mealPlanUpdatedAt: updatedAt });
  } catch (err) {
    return Response.json({ error: 'Failed to upload image', detail: err.message }, { status: 500 });
  }
}

// DELETE /api/images/:listId — remove image from R2 and clear URL from KV atomically
export async function onRequestDelete({ params, env }) {
  if (!env.IMAGES_BUCKET) {
    return Response.json({ error: 'IMAGES_BUCKET not bound' }, { status: 503 });
  }
  const { listId } = params;
  try {
    // Remove from R2
    await env.IMAGES_BUCKET.delete(`meal-plan/${listId}.jpg`);

    // Clear URL from list in KV atomically
    const list = await getList(env, listId);
    if (list) {
      delete list.mealPlanUrl;
      delete list.mealPlanUpdatedAt;
      await saveList(env, list, { role: 'editor' });
    }

    return Response.json({ ok: true });
  } catch (err) {
    return Response.json({ error: 'Failed to delete image', detail: err.message }, { status: 500 });
  }
}
