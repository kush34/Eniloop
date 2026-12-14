import { TextareaRenderable, type CliRenderer } from '@opentui/core';

const MAX_INPUT_ROWS = 6;

/** A wrapped editor grows with its content until it reaches its viewport limit. */
export function createPromptInput(renderer: CliRenderer, submit: () => void): TextareaRenderable {
  const input = new TextareaRenderable(renderer, {
    width: '100%', height: 1, flexShrink: 0, wrapMode: 'char', scrollMargin: 0,
    placeholder: 'Ask Eniloop…  (/help for commands)',
    keyBindings: [
      { name: 'return', action: 'submit' },
      { name: 'kpenter', action: 'submit' },
      { name: 'linefeed', action: 'submit' },
      { name: 'return', shift: true, action: 'newline' }
    ],
    onSubmit: submit
  });
  const resize = () => {
    const limit = Math.max(1, Math.min(MAX_INPUT_ROWS, renderer.height - 6));
    input.height = input.plainText ? Math.max(1, Math.min(limit, input.editorView.getTotalVirtualLineCount())) : 1;
  };
  input.onContentChange = resize;
  renderer.on('resize', () => { queueMicrotask(resize); });
  return input;
}

export function setPromptText(input: TextareaRenderable, value: string) {
  input.setText(value);
  input.gotoBufferEnd();
  input.onContentChange?.({});
}
