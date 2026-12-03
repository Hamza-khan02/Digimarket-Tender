/** Applies one streamed assistant event to the message being written (returns a new object). */
export function applyEvent(message, { event, data }) {
  switch (event) {
    case 'token':
      return { ...message, content: `${message.content ?? ''}${data.text ?? ''}` };
    case 'stage':
      return { ...message, stages: [...(message.stages ?? []), { stage: data.stage, label: data.label }] };
    case 'tool':
      return { ...message, stages: [...(message.stages ?? []), { stage: 'tool', label: 'Running the extraction pipeline' }] };
    case 'notice':
    case 'batch_notice':
      return { ...message, notices: [...(message.notices ?? []), data.message] };
    case 'batch_error':
      return { ...message, notices: [...(message.notices ?? []), `A record failed: ${data.message}`] };
    case 'result':
      return { ...message, results: [...(message.results ?? []), data.result] };
    case 'batch': {
      const batches = message.batches ?? [];
      const index = batches.findIndex((b) => b.id === data.batch.id);
      const next = index === -1 ? [...batches, data.batch] : batches.map((b, i) => (i === index ? { ...b, ...data.batch } : b));
      return { ...message, batches: next };
    }
    case 'question':
      return { ...message, question: data.question };
    case 'error':
      return { ...message, error: data.message };
    case 'assistant_message':
      return { ...message, id: data.id };
    default:
      return message; // user_message, done
  }
}
