// A parent shell may have tracing enabled for another project. Keep workflow payloads local.
for (const key of Object.keys(process.env)) {
  if (/^(LANGSMITH|LANGCHAIN)_/.test(key)) delete process.env[key]
}
export {}
