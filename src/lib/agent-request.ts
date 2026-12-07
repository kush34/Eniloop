// A standalone @nopr applies only to this agent request, not file paths or chat messages.
const noPullRequest = /(^|\s)@nopr(?=\s|$)/gi;
const issueReference = /^\s*(\d+)\s*$|(?:^|\s)#(\d+)(?=\s|$)/;

export function parseAgentRequest(text: string) {
  let noPr = false;
  const prompt = text.replace(noPullRequest, (_match, whitespace: string) => { noPr = true; return whitespace; });
  const match = prompt.match(issueReference);
  if (!match) return { number: '', instructions: prompt.trim(), noPr };
  return { number: match[1] ?? match[2], instructions: (prompt.slice(0, match.index) + ' ' + prompt.slice(match.index! + match[0].length)).replace(/[ \t]+/g, ' ').trim(), noPr };
}
