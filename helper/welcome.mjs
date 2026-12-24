/** Welcomes people who join, one at a time. */
const BUSY = 3;        // with more people waiting than this, skip the avatar: it is the slow part
const FULL = 25;       // a raid: stop posting, so the channel isn't flooded
const AGAIN = 600;     // someone who leaves and rejoins is welcomed once

export function createWelcome({ actions, settings, now, render, plain, warn }) {
  const waiting = [], seen = new Map();
  let working = false, warned = -Infinity;

  async function post({ userId, avatarUrl }) {
    const image = waiting.length > BUSY ? plain : await render(avatarUrl).catch(e => (console.error('welcome image', e.message), plain));
    await actions.send(settings.welcomeChannel, {
      embeds: [{ description: `Welcome <@${userId}> to DevLounge. Please head over to <#${settings.startChannel}> to get started!`, color: 0x0a9bff, image: { url: 'attachment://welcome.gif' } }],
      files: [{ attachment: image, name: 'welcome.gif' }],
      allowedMentions: { parse: [] },
    });
  }

  return {
    async onJoin(person) {
      if (!settings.welcomeChannel) return;
      const at = now();
      for (const [id, when] of seen) if (at - when >= AGAIN) seen.delete(id);
      if (seen.has(person.userId)) return;
      seen.set(person.userId, at);
      if (waiting.length >= FULL) {
        if (at - warned >= AGAIN) { warned = at; await warn('⚠️ A lot of people are joining at once, so LoungeBot is skipping some welcome messages. If it’s a raid, use `/raid on`.'); }
        return;
      }
      waiting.push(person);
      if (working) return;
      working = true;
      try {
        while (waiting.length) await post(waiting.shift()).catch(e => console.error('welcome', e.message));
      } finally { working = false; }
    },
  };
}
