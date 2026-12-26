export function oneAtATime() {
  let last: Promise<unknown> = Promise.resolve();
  return <Result>(work: () => Promise<Result>) => {
    const next = last.then(work);
    last = next.catch(() => {});
    return next;
  };
}
