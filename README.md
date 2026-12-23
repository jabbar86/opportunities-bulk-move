# opportunities-bulk-move

In a CRM, an opportunity is a deal that sits in one stage of a sales pipeline.
Users often need to select a large set of deals and move them all to another
stage at once.

The goal of this project is to build a backend service that does this for up to
50,000 opportunities in a single action. The user submits a filter and a target
stage, gets a job handle back immediately, and can follow the progress while the
work happens in the background.

The move should:

- apply only once, even if the same request is retried
- finish correctly if the worker is killed partway through
- report real progress, so users can tell slow, stuck and failed apart
- stay correct while users move the same opportunities by hand
- avoid slowing down other requests or other workspaces
