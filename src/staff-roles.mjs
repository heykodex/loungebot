/**
 * Discord roles that grant a rank without anyone running /staff set. Same IDs as the website's department roles.
 * Role IDs are not secrets. Ranks set with /staff set still apply on top of these.
 */
export const ROLE_RANKS = {
  moderator: ['1584110805744488569', '1286650732899991552'],            // Trial and Moderator
  senior: ['1335377559227072552'],                                       // Senior Moderator
  head: ['1357087238105731287'],                                         // Head Moderator / Head Event Organizer
  management: ['1162970194495414335', '1284669920138887198'],            // Administrator, Founder
};
/** Event Team roles: may use the event-facing staff commands (such as /view alts) but get no moderation rank. */
export const EVENT_TEAM_ROLES = ['1584110983700283402', '1286190434263240764', '1584109480042430576', '1357087238105731287'];
