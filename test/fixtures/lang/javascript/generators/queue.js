/* Job queue worker. */

export function* idSequence(start = 1) {
  let id = start;
  while (true) yield id++;
}

async function* readLines(stream) {
  for await (const chunk of stream) yield* chunk.split('\n');
}

export default async function processQueue(queue) {
  class Attempt {
    constructor(job) {
      this.job = job;
    }
  }
  const attempts = [];
  function retry(job) {
    attempts.push(new Attempt(job));
  }
  for (const job of queue) retry(job);
  return attempts;
}

export { readLines as lines };
