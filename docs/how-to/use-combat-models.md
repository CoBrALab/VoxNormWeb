# How to harmonize with ComBat models

Without ComBat, the app scores a subject as if their scan came from the UK Biobank scanner and sequence, so differences between your site and UK Biobank show up in the z-scores. If your site has fitted ComBat models with VoxNorm, the app can remove those differences before it scores each map. This guide shows how.

What the correction does is explained in [The normative model](../explanation/normative-model.md#site-effects-and-combat).

## Before you start

You need:

- ComBat models from `voxnorm combat --mode fit`: one `<marker>.npz` file per marker, in one folder (`FA.npz`, `MD.npz`, `ICVF.npz`, `ISOVF.npz`, `OD.npz`). You do not need all five.
- The name of the scan's **batch** (its site or protocol), as it was named when the models were fitted.
- Models fitted on the same voxels as the store. VoxNorm's models and store both follow `templates/UKB/mask_2mm_voxel_index.parquet`.

## Give the app the models

1. Under **Normative models → ComBat models**, either enter the URL of the folder that holds the `.npz` files, or click **Choose a local ComBat model folder** and choose it. A URL must allow CORS, as for a [model store](serve-model-store.md#from-a-web-host).
2. Wait for the line under the box to name the folder and the markers it has models for, for example `combat_models · FA, MD`. The status line lists the batches the models were fitted on, and the markers that have no model.
3. In **Batch**, choose the scan's batch. The list holds every batch that any of the models was fitted on.

If one of the models was not fitted on the batch you chose, an error under **Batch** names that model, and **Compute z-maps** stays disabled. The app never uses another batch instead. Choose another batch, or remove that model from the folder.

The app keeps the batch you chose when you change the models. If the new models do not know it, the list shows it as `<batch> (not in these models)`, with the same error.

## Run

Click **Compute z-maps** as usual. The technical log has one line for the run that names the models, the batch and the markers corrected. A marker without a model is scored without correction, and the log says so.

The outputs are the same files as without ComBat. The harmonized maps are not downloaded.

## Score without ComBat again

Click **Remove ComBat models**, or clear the URL.

## In automation

The automation operation `zmap` takes `combatUrl` and `batch`, beside the session's raw files. `batch` is required with `combatUrl`. See `apps/voxnormweb/automation.json`.

## If the models are refused

A model of another format or of another marker is refused, and nothing runs until you fix or remove it. The message names the file and the problem.
