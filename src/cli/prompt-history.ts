/** Session-only history for submitted prompts; the current draft is restored after browsing. */
export class PromptHistory {
  private prompts: string[] = [];
  private index = 0;
  private draft = '';

  add(prompt: string) {
    if (prompt.trim()) this.prompts.push(prompt);
    this.index = this.prompts.length;
    this.draft = '';
  }

  previous(current: string): string {
    if (!this.prompts.length) return current;
    if (this.index === this.prompts.length) this.draft = current;
    this.index = Math.max(0, this.index - 1);
    return this.prompts[this.index];
  }

  next(current: string): string {
    if (this.index >= this.prompts.length) return current;
    this.index++;
    return this.index === this.prompts.length ? this.draft : this.prompts[this.index];
  }
}
