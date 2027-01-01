/** Discord's HTTP interactions endpoint. */
import { PUBLIC_COMMANDS, runCommand, runComponent } from './commands.mjs';
import { notTheirs } from './levels.mjs';
import { simple, COLORS } from './embeds.mjs';
import { UserError } from './util.mjs';
import { ticketModal, submitTicket } from './tickets.mjs';
import { isMarket, reportModal, runMarketCommand, runMarketComponent, runMarketModal } from './marketplace.mjs';

const fromHex = s => new Uint8Array((s.match(/../g) ?? []).map(b => parseInt(b, 16)));
const json = (body, status = 200) => Response.json(body, { status });

export async function verifySignature(publicKey, signature, timestamp, body) {
  if (!/^[0-9a-f]{128}$/i.test(signature ?? '') || !/^\d+$/.test(timestamp ?? '')) return false;
  const key = await crypto.subtle.importKey('raw', fromHex(publicKey), { name: 'Ed25519' }, false, ['verify']);
  return crypto.subtle.verify('Ed25519', key, fromHex(signature), new TextEncoder().encode(timestamp + body));
}

export async function handleInteraction(ctx, request, waitUntil) {
  if (Number(request.headers.get('content-length')) > 100_000) return json({ error: 'too large' }, 413);
  const body = await request.text();
  const timestamp = request.headers.get('x-signature-timestamp');
  if (!(await verifySignature(ctx.config.publicKey, request.headers.get('x-signature-ed25519'), timestamp, body)) || Math.abs(ctx.now() - Number(timestamp)) > 300)
    return new Response('invalid request signature', { status: 401 });

  const interaction = JSON.parse(body);
  if (interaction.type === 1) return json({ type: 1 });
  const command = interaction.type === 2, modal = interaction.type === 5;
  if (!command && !modal && interaction.type !== 3) return json({ error: 'unsupported' }, 400);
  if (interaction.guild_id !== ctx.config.guildId || !interaction.member)
    return json({ type: 4, data: { flags: 64, content: 'The DevLounge bot only works inside the DevLounge server.' } });

  if (!command && interaction.data.custom_id.startsWith('lb:') && notTheirs(interaction))
    return json({ type: 4, data: { flags: 64, content: 'Only the person who opened this leaderboard can turn its pages. Use `/leaderboard` to get your own.' } });

  // Discord may redeliver; a command must never run twice.
  const fresh = await ctx.db.exec('INSERT OR IGNORE INTO interactions (id, created_at) VALUES (?,?)', [interaction.id, ctx.now()]);
  if (!fresh.rowsAffected) return json({ type: 4, data: { flags: 64, content: 'That command was already received.' } });

  const market = isMarket(interaction);
  // The Report button opens a form straight away; the report is sent when the form is submitted.
  if (market && interaction.type === 3 && interaction.data.custom_id.startsWith('mk:report:')) return json(reportModal(interaction.data.custom_id.split(':')[2]));
  // Picking what a ticket is about opens its form.
  const ticket = modal && interaction.data.custom_id.startsWith('tk:form:');
  if (interaction.type === 3 && /^tk:(pick$|new:)/.test(interaction.data.custom_id)) return json(ticketModal(interaction.data.values?.[0] ?? interaction.data.custom_id.split(':')[2]));
  if (modal && !market && !ticket) return json({ error: 'unsupported' }, 400);

  const work = (async () => {
    let reply;
    try {
      reply = await (ticket ? submitTicket(ctx, interaction) : market ? (command ? runMarketCommand(ctx, interaction) : modal ? runMarketModal(ctx, interaction) : runMarketComponent(ctx, interaction)) : command ? runCommand(ctx, interaction) : runComponent(ctx, interaction));
    } catch (e) {
      if (!(e instanceof UserError)) console.error('interaction failed', e.stack ?? e.message);
      reply = simple('That didn’t work', e instanceof UserError ? e.message : `Something went wrong on our side. ${ticket ? 'Try again in a minute.' : 'Check `/modlogs` before retrying.'}`, COLORS.error);
    }
    await ctx.discord.editReply(ctx.config.appId, interaction.token, reply).catch(e => console.error('reply failed', e.message));
  })();
  waitUntil(work);
  if (command && PUBLIC_COMMANDS.has(interaction.data.name)) return json({ type: 5 });
  // Everyone shares a giveaway, a raid alert or the market rules, so their buttons answer privately instead of changing it.
  // A ticket form that came from a private message answers in that same message.
  if (ticket && Number(interaction.message?.flags) & 64) return json({ type: 6 });
  const privately = command || modal || market || /^(gw:enter:|raid:|(mr|in|sc):open$|mr:post$|tk:start$|(cz|rs):join:|rs:open:)/.test(interaction.data.custom_id);
  return json(privately ? { type: 5, data: { flags: 64 } } : { type: 6 });
}
