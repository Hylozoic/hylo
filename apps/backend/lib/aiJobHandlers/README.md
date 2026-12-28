# AI job handlers

One file per kind of Hylo Pro AI job (see `lib/aiJobs.js`), named after the kind:
`groupThemeImport.js` runs jobs started with `startAiJob({ kind: 'groupThemeImport', ... })`.

The default export does the work in the worker process:

```js
export default async function (input, { jobId, userId, groupId }) {
  // ... call the model (in a child process, see lib/aiChildProcess.js), record usage
  // with recordAiUsage({ ..., reference: `ai-job:${jobId}` }) so it counts once ...
  return result // plain JSON, returned to the web by the aiJob query
}
```

Throw an error written for the person who asked: its message is what they are shown. To have it
shown in their language, throw a `GraphQLError` with an `extensions.code` of its own and add that
code to `aiJobServerError` in the web's `util/aiJob.js`, with the text in every locale file.
