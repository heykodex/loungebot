/**
 * New banners on messages that are already posted. When LOOK (util.mjs) changes, the every-minute check goes through the
 * channels once, finds the bot's own panels and edits them where they are, so nobody has to post them again.
 */
import { PANELS, verifyPanel, upload } from './panels.mjs';
import { LOOK } from './util.mjs';

const MAKE = { verify: ctx => verifyPanel(ctx) }; // by the name of the banner
for (const [file, id] of Object.entries({ info: 'info', 'scam-awareness': 'scams', partner: 'partner', ceazy: 'ceazy', roschool: 'roschool', tickets: 'tickets', 'market-rules': 'market' })) MAKE[file] = PANELS[id].make;
const READABLE = new Set([0, 5]), LAST = 100, COST = 7; // the most requests one panel takes: channels, invite, banner, edit, and some tries again

const pictureOf = m => m.embeds?.[0]?.image?.url?.split('?')[0].split('/').pop().replace(/\.gif$/, '');
/** Ceazy's and RoSchool's invites are only on their buttons. */
const inviteOf = m => m.components?.flatMap(r => r.components ?? []).map(c => c.custom_id?.match(/^(?:cz|rs):join:(.+)$/)?.[1]).find(Boolean);

async function refresh(ctx, m, file) {
  const invite = inviteOf(m), payload = await (async () => MAKE[file](ctx, { invite: invite && `https://discord.gg/${invite}` }))().catch(e => {
    if (e.status >= 500 || e.status === 429) throw e;
    console.error('panel keeps its text', file, e.message); // such as an invite that stopped working: only the picture changes
    return { embeds: [{ ...m.embeds[0], image: { url: `${ctx.config.panelImages}/${file}.gif` } }] };
  });
  const [body, picture] = await upload(ctx, payload);
  if (!picture) throw Object.assign(new Error('banner not loaded'), { status: 503 });
  await ctx.discord.editMessage(m.channel_id, m.id, { ...body, attachments: [{ id: 0, filename: picture.name }] }, picture); // the old picture goes away
}

/** `state` is remembered between runs: which look everything has, and the channels still to do. */
export async function refreshPanels({ ctx, state, room }) {
  if (!ctx.config.panelImages || (state.look === LOOK && !state.left?.length) || room() < COST + 2) return;
  if (state.look !== LOOK) { state.left = (await ctx.discord.getChannels(ctx.config.guildId)).filter(c => READABLE.has(c.type) && c.last_message_id).map(c => c.id); state.look = LOOK; state.done = []; state.tries = 0; }
  while (state.left.length && room() > COST) {
    const channel = state.left[0];
    try {
      const mine = (await ctx.discord.getLatest(channel, LAST)).filter(m => m.author?.id === ctx.config.appId && Object.hasOwn(MAKE, pictureOf(m) ?? '') && !state.done.includes(m.id));
      for (const m of mine) {
        if (room() < COST) return; // the rest of this channel is for the next minute
        await refresh(ctx, { ...m, channel_id: channel }, pictureOf(m));
        state.done.push(m.id);
      }
    } catch (e) {
      const later = !e.status || e.status === 429 || e.status >= 500;
      if (later && ++state.tries < 30) return void console.error('panels', channel, e.message);
      if (e.status !== 403) console.error('panel skipped', channel, e.message); // channels it can't read are fine
    }
    state.left.shift();
  }
  if (!state.left.length) { console.log(`panels: ${state.done.length} updated`); state.done = []; }
}
