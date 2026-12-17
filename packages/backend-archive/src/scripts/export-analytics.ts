import path from 'node:path'
import { parseArgs } from 'node:util'

import {
  claimLocalExportDir,
  EXECUTION_DAY_TABLES,
  exportSilverTables,
  localDirCompletionStore,
  localDirSink,
  SILVER_CHANGE_TABLES,
  SILVER_TABLES,
  selectSilverTables,
  writeAllSilverTables,
} from 'backend-analytics'

import { archivalConfig } from '@/helpers/archival/config'
import { archivalDbReader } from '@/helpers/archival/db'
import logger from '@/helpers/archival/logger'
import { archiveS3Client } from '@/helpers/archival/s3-client'

const USAGE = `Usage: analytics:export [--tables a,b] [--full] (--out <dir> | --s3)
  --tables  Comma-separated silver tables. Default: all.
  --full    Write each change table, such as flow_step, as a full copy. Use after a direct database write.
  --out     Write the files under this local folder. Runs in any APP_ENV.
  --s3      Write to ANALYTICS_BUCKET, exactly as the nightly job does. Prod and staging only.
Execution tables get final days only. execution_inflight is written by the nightly job only.`

const main = async (): Promise<void> => {
  const { values } = parseArgs({
    options: {
      tables: { type: 'string' },
      out: { type: 'string' },
      s3: { type: 'boolean', default: false },
      full: { type: 'boolean', default: false },
    },
  })

  if (Boolean(values.out) === values.s3) {
    throw new Error(USAGE)
  }

  const selected = values.tables
    ? selectSilverTables(values.tables.split(',').map((name) => name.trim()))
    : {
        tables: SILVER_TABLES,
        changeTables: SILVER_CHANGE_TABLES,
        executionDayTables: EXECUTION_DAY_TABLES,
        executionSnapshotTables: [],
      }

  if (selected.executionSnapshotTables.length > 0) {
    throw new Error(USAGE)
  }

  if (values.out) {
    const dir = path.resolve(values.out)
    await claimLocalExportDir(dir, {
      appEnv: archivalConfig.appEnv,
      host: archivalConfig.postgresReaderHost,
      database: archivalConfig.postgresDatabase,
    })
    await writeAllSilverTables({
      db: archivalDbReader,
      ...selected,
      full: values.full,
      source: 'backfill',
      sink: localDirSink(dir),
      store: localDirCompletionStore(dir),
    })
    logger.info({ event: 'analytics.export.local.done', dir })

    return
  }

  await exportSilverTables({
    db: archivalDbReader,
    s3Client: archiveS3Client,
    appEnv: archivalConfig.appEnv,
    bucket: archivalConfig.analyticsBucket,
    ...selected,
    full: values.full,
    source: 'backfill',
  })
}

main()
  .then(async () => {
    await archivalDbReader.destroy()
    process.exit(0)
  })
  .catch(async (error) => {
    logger.error({ event: 'analytics.export.error', err: error })
    await archivalDbReader.destroy()
    process.exit(1)
  })
