import { readFileSync } from 'node:fs'
import path from 'node:path'

import { expect, test } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import Cryptr from 'cryptr'

import {
  AUTH_FILE_ENCRYPTION_SECRET,
  AUTH_STATE_FILE,
  BASE_URL,
  MAILBOX,
  MAILSENDER,
  TRIGGER_FORM_ID,
} from '../config'
import { chooseActionApp } from '../utils/choose-action-app'
import { getPopperFor } from '../utils/get-popper'
import { checkGmail } from '../utils/gmail-check'
import { richTextType } from '../utils/richtext-type'
import dayjs from '../utils/timezone'
import { waitForAnimationEnd } from '../utils/wait-for-animation-end'
// import { closeAnnouncementModal } from '../utils/close-announcement-modal'

const SUBJECT_PREFIX = 'End to End FormSG Trigger Submission '
const CHECKBOX_OTHER_ANSWER = 'E2E other'
const CHECKBOX_ANSWER = `Checkbox 1, Others: ${CHECKBOX_OTHER_ANSWER}`

// A fixed date fails once it passes, because a form can reject past dates.
const DATE_ANSWER = dayjs().add(1, 'day')

// Labels follow Plumber's numbering, which skips the header, paragraph and
// image fields on the form.
const EXPECTED_FIELD_VARIABLES: [label: string, value: string][] = [
  ['3. Long answer', 'Test long answer'],
  ['4. Radio', 'Radio 2'],
  ['5. Checkbox', CHECKBOX_ANSWER],
  ['6. Dropdown', 'Dropdown 2'],
  ['7. Rating', '4'],
  ['8. Yes/No', 'Yes'],
  ['9. Number', '42'],
  ['10. Decimal', '2.5'],
  ['11. Date', DATE_ANSWER.format('DD MMM YYYY')],
  ['12. Email', 'e2e@open.gov.sg'],
  ['13. Mobile number', '+6598765432'],
  ['14. Home number', '+6561234567'],
  ['15.1. Block number - Local address', '51'],
  ['15.2. Street name - Local address', 'BRAS BASAH ROAD'],
  ['15.3. Building name - Local address', 'Plumber Tower'],
  ['15.4. Unit number - Local address', '#08-123'],
  ['15.5. Postal code - Local address', '189554'],
  // Plumber uppercases NRICs when the pipe sets no NRIC filter.
  ['16. NRIC/FIN', 'S1234567D'],
  ['17. UEN', '53308249L'],
  ['18. Country/Region', 'SINGAPORE'],
  ['19. Signature', 'Signature captured'],
  ['20. Row 1 Table Text Field - Table', 'Row one'],
  ['20. Row 1 Table Dropdown - Table', 'Dropdown 1'],
  ['20. Row 2 Table Text Field - Table', 'Row two'],
  ['20. Row 2 Table Dropdown - Table', 'Dropdown 2'],
]

const escapeRegExp = (value: string) =>
  value.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`)

const getVariableItem = (container: Locator, label: string, value: string) =>
  container
    .getByTestId('variable-suggestion-item')
    .filter({ hasText: new RegExp(`^${escapeRegExp(label)}`) })
    .filter({ has: container.page().getByText(value, { exact: true }) })

const selectComboboxOption = async (
  formPage: Page,
  combobox: Locator,
  option: string,
) => {
  // Clicking the combobox only focuses it. Typing opens the option list.
  await combobox.fill(option)
  await formPage.getByRole('option', { name: option, exact: true }).click()
}

const drawSignature = async (formPage: Page) => {
  const canvas = formPage.locator('canvas')
  await canvas.scrollIntoViewIfNeeded()
  const box = await canvas.boundingBox()

  if (!box) {
    throw new Error('Cannot find the signature canvas')
  }

  await formPage.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.5)
  await formPage.mouse.down()
  await formPage.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.3, {
    steps: 5,
  })
  await formPage.mouse.move(box.x + box.width * 0.8, box.y + box.height * 0.6, {
    steps: 5,
  })
  await formPage.mouse.up()
}

const submitForm = async (
  formPage: Page,
  shortAnswer: string,
  attachmentFilename: string,
): Promise<string> => {
  await formPage.goto(`/${TRIGGER_FORM_ID}`)
  await formPage
    .locator('input[aria-label="1. Short answer"]')
    .fill(shortAnswer)
  await formPage
    .locator('input[type="file"]')
    .setInputFiles(path.join(__dirname, `../data/${attachmentFilename}`))
  await formPage
    .getByRole('textbox', { name: '3. Long answer' })
    .fill('Test long answer')

  // FormSG hides choice inputs behind styled controls, and the "Others" text
  // input overlaps its label. Only the option text takes a click reliably.
  for (const [role, name] of [
    ['radio', 'Radio 2'],
    ['checkbox', 'Checkbox 1'],
    ['checkbox', 'Others'],
  ] as const) {
    const choice = formPage.getByRole(role, { name })
    await choice.locator('..').getByText(name, { exact: true }).click()
    await expect(choice).toBeChecked()
  }

  await formPage
    .getByRole('textbox', { name: '"Other" response' })
    .nth(1)
    .fill(CHECKBOX_OTHER_ANSWER)
  await selectComboboxOption(
    formPage,
    formPage.getByRole('combobox', { name: /^6\.\s*Dropdown/ }),
    'Dropdown 2',
  )
  // The star icon, not the visually hidden radio input, takes the click.
  await formPage.getByRole('radio', { name: '4 stars' }).locator('..').click()
  await expect(formPage.getByText('4 selected')).toBeVisible()
  await formPage
    .getByRole('button', { name: /^8\. Yes\/No Yes option/ })
    .click()
  await formPage.getByRole('spinbutton', { name: '9. Number' }).fill('42')
  await formPage.getByRole('spinbutton', { name: '10. Decimal' }).fill('2.5')
  const dateInput = formPage.getByRole('textbox', { name: /^11\.\s*Date/ })
  const dateInputValue = DATE_ANSWER.format('DD/MM/YYYY')
  await dateInput.pressSequentially(dateInputValue)
  await expect(dateInput).toHaveValue(dateInputValue)
  await formPage
    .getByRole('textbox', { name: /^12\.\s*Email/ })
    .fill('e2e@open.gov.sg')
  await formPage
    .getByRole('textbox', { name: /^13\.\s*Mobile number/ })
    .fill('98765432')
  await formPage
    .getByRole('textbox', { name: /^14\.\s*Home number/ })
    .fill('61234567')
  // Fill the address by hand. "Find address" calls an external lookup API.
  await formPage.locator('input[aria-label="15. Postal Code"]').fill('189554')
  await formPage.locator('input[aria-label="15. Block Number"]').fill('51')
  await formPage
    .locator('input[aria-label="15. Street name"]')
    .fill('BRAS BASAH ROAD')
  await formPage
    .locator('input[aria-label="15. Building name"]')
    .fill('Plumber Tower')
  await formPage.locator('input[aria-label="15. Level number"]').fill('08')
  await formPage.locator('input[aria-label="15. Unit Number"]').fill('123')
  await formPage.locator('input[aria-label="16. NRIC/FIN"]').fill('s1234567d')
  await formPage.locator('input[aria-label="17. UEN"]').fill('53308249L')
  await selectComboboxOption(
    formPage,
    formPage.getByRole('combobox', { name: /^18\.\s*Country\/Region/ }),
    'Singapore',
  )
  await drawSignature(formPage)

  const tableTextFields = formPage.getByRole('textbox', {
    name: 'Table Text Field',
  })

  const tableDropdowns = formPage.getByRole('combobox', {
    name: /^Table Dropdown/,
  })

  await tableTextFields.nth(0).fill('Row one')
  await selectComboboxOption(formPage, tableDropdowns.nth(0), 'Dropdown 1')
  await tableTextFields.nth(1).fill('Row two')
  await selectComboboxOption(formPage, tableDropdowns.nth(1), 'Dropdown 2')

  await formPage.getByRole('button', { name: 'Submit now' }).click()
  await expect(
    formPage.locator('a:has-text("Submit another response")'),
  ).toBeVisible({
    timeout: 15_000,
  })

  const responseIdContainer = await formPage
    .locator('p:has-text("Response ID")')
    // oxlint-disable-next-line unicorn/prefer-dom-node-text-content -- Playwright innerText returns rendered text and never null
    .innerText()

  const responseIdMatches = responseIdContainer.match(
    /Response ID: ([a-z0-9]+)/,
  )

  if (!responseIdMatches || !responseIdMatches[1]) {
    throw new Error('Cannot find Response ID on FormSG post-submission page')
  }

  return responseIdMatches[1]
}

let page: Page
let sideDrawer: Locator

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage({
    baseURL: BASE_URL,
    storageState: JSON.parse(
      new Cryptr(AUTH_FILE_ENCRYPTION_SECRET).decrypt(
        readFileSync(AUTH_STATE_FILE).toString(),
      ),
    ),
  })
})

test.describe.serial('Trigger FormSG', () => {
  let formResponseId = ''
  test('Can create FormSG connection', async () => {
    await page.goto('/flows')

    // close new announcement modal
    // await closeAnnouncementModal(page)

    await page.getByTestId('create-flow-button').click()

    // pop open the create pipe modal
    const portal = page.locator('div[class="chakra-portal"]') // should only have one
    await portal.getByRole('button', { name: 'Start from scratch' }).click()
    await page.keyboard.type('Test formSG pipe') // input should be focused immediately
    await portal.getByRole('button', { name: 'Next' }).click()

    // choose empty trigger step to pop open modal
    await page
      .locator('p:has-text("Choose how you want your workflow to start")')
      .click({ force: true }) // NOTE: set force to true as the element is pulsing

    // choose app and connection to FormSG
    await portal.locator('span:has-text("FormSG")').click()
    await portal
      .locator('div[role="group"]:has-text("Choose connection")')
      .locator('input')
      .click()
    await portal
      .locator(`li[role="option"]:has-text("${TRIGGER_FORM_ID}")`)
      .click()
    // Connect from connection modal and add step
    await portal.getByRole('button', { name: 'Connect' }).click()
    await portal.getByRole('button', { name: 'Add FormSG step' }).click()

    sideDrawer = page.locator('div[data-test="editor-right-drawer"]')
    await waitForAnimationEnd(sideDrawer)
    await expect(sideDrawer.getByText('Connected to')).toBeVisible()
  })

  test('Should auto check step when after setting conenction', async () => {
    await expect(
      sideDrawer.getByText('Step was set up successfully!'),
    ).toBeVisible()
    await expect(
      sideDrawer.getByText('mock data made from your form fields'),
    ).toBeVisible()
    // test results should expand
    await expect(
      sideDrawer.locator('div[data-test="variable-suggestion-group"]'),
    ).toBeVisible()
  })

  test('Can generate mock data on button click', async () => {
    await sideDrawer.getByTestId('formsg-check-again-button').click()
    await expect(
      sideDrawer.getByText('Step was set up successfully!'),
    ).toBeVisible()
    await expect(
      sideDrawer.getByText('mock data made from your form fields'),
    ).toBeVisible()
  })

  test('Can receive FormSG webhooks correctly', async ({ browser }) => {
    // Real submission
    const formPage = await browser.newPage({ baseURL: 'https://form.gov.sg' })
    formResponseId = await submitForm(
      formPage,
      'Test short answer',
      'sample-attachment.png',
    )
    await formPage.close()
    let maxRetries = 2

    while (maxRetries > 0) {
      try {
        sideDrawer = page.locator('div[data-test="editor-right-drawer"]')
        await waitForAnimationEnd(sideDrawer)
        await sideDrawer.getByTestId('formsg-check-again-button').click()
        // check to make sure that the webhook has arrived and been processed
        await expect(sideDrawer.getByText(formResponseId)).toBeVisible()
        await expect(
          sideDrawer.getByTestId('formsg-check-again-button'),
        ).toBeVisible()
        // check that the check again button has the dropdown menu now
        await expect(
          sideDrawer.getByTestId('formsg-check-again-button-dropdown'),
        ).toBeVisible()
        break
      } catch (error) {
        maxRetries--

        if (maxRetries === 0) {
          throw error
        } else {
          await page.waitForTimeout(3000)
        }
      }
    }
  })

  test('Shows every field answer from the real submission', async () => {
    const expectedVariables: [label: string, value: string][] = [
      ['1. Short answer', 'Test short answer'],
      ['2. Attachment (Filename)', 'sample-attachment.png'],
      ...EXPECTED_FIELD_VARIABLES,
    ]

    for (const [label, value] of expectedVariables) {
      await expect(
        getVariableItem(sideDrawer, label, value),
        `${label} should show ${value}`,
      ).toHaveCount(1)
    }
  })

  test('Can toggle between mock data and real submission', async () => {
    // toggle back to mock data
    await sideDrawer.getByTestId('formsg-check-again-button-dropdown').click()
    await sideDrawer.getByText('Use mock data').click()
    await expect(
      sideDrawer.getByText('mock data made from your form fields'),
    ).toBeVisible()
    await expect(
      sideDrawer.getByTestId('formsg-check-again-button'),
    ).toHaveText('Check with mock data')

    // toggle back to last submission
    await sideDrawer.getByTestId('formsg-check-again-button-dropdown').click()
    await sideDrawer.getByText('Use last submission').click()
    await expect(sideDrawer.getByText(formResponseId)).toBeVisible()
    await expect(
      sideDrawer.getByTestId('formsg-check-again-button'),
    ).toHaveText('Check with last submission')
  })

  test('Should auto check step after reconnecting', async () => {
    // reconnect to same form
    await page.getByRole('button', { name: 'Reconnect' }).click()
    const portal = page.locator('div[class="chakra-portal"]')
    await expect(
      portal.locator(
        `div[data-status="success"]:has-text("Your form is connected successfully.")`,
      ),
    ).toBeVisible()

    await portal.getByRole('button', { name: 'Save and continue' }).click()
    await expect(
      sideDrawer.getByText('Step was set up successfully!'),
    ).toBeVisible()
    // test results should expand
    await expect(
      sideDrawer.locator('div[data-test="variable-suggestion-group"]'),
    ).toBeVisible()
  })

  test('Can be published', async () => {
    const portal = page.locator('div[class="chakra-portal"]') // should only have one

    // choose empty action step and select email by postman
    await page.locator('div[data-test="flow-step"]').nth(1).click()
    await chooseActionApp(portal, 'Send a message', 'Email by Postman')

    const subjectFormField = sideDrawer.locator(
      'div[data-test="text-input-group"]:has-text("Subject")',
    )

    await richTextType(
      subjectFormField.locator(
        'div.editor__content div[contenteditable="true"]',
      ),
      SUBJECT_PREFIX,
    )
    const subjectPopper = getPopperFor(subjectFormField, 0)
    await subjectPopper
      .locator(
        'div[data-test="variable-suggestion-item"]:has-text("Submission ID")',
      )
      .click()

    const bodyFormField = sideDrawer.locator(
      'div[data-test="text-input-group"]:has-text("Body")',
    )

    const bodyEditor = bodyFormField.locator(
      'div.editor__content div[contenteditable="true"]',
    )

    await richTextType(bodyEditor, 'Short Answer: ')
    const bodyPopper = getPopperFor(bodyFormField, 1)
    await bodyPopper
      .locator(
        'div[data-test="variable-suggestion-item"]:has-text("1. Short answer")',
      )
      .click()
    // Typing through the locator would `fill` over the inserted variable.
    await expect(bodyEditor).toBeFocused()
    await page.keyboard.type(' Checkbox: ')
    await getVariableItem(bodyPopper, '5. Checkbox', CHECKBOX_ANSWER).click()

    await richTextType(
      sideDrawer
        .locator(
          'div[role="group"]:has(> label:has-text("Recipient email(s)")) div[data-test="text-input-group"]',
        )
        .locator('div.editor__content div[contenteditable="true"]'),
      MAILBOX,
      sideDrawer.locator(
        'div[role="group"]:has(div[data-test="text-input-group"]) > label:has-text("Recipient email(s)")',
      ),
    )

    const senderNameFormField = sideDrawer.locator(
      'div[data-test="text-input-group"]:has-text("Sender Name")',
    )

    // The variable panel opens below its field, so it would cover Attachments.
    await richTextType(
      senderNameFormField.locator(
        'div.editor__content div[contenteditable="true"]',
      ),
      'End to End Test',
      senderNameFormField.locator('label'),
    )
    await sideDrawer
      .locator('div[role="group"]:has-text("Attachments")')
      .locator('div[aria-haspopup="dialog"]')
      .click()
    await page
      .locator(
        'div[data-test="attachment-group"]:has-text("sample-attachment.png")',
      )
      .click()
    // manually upload an attachment
    await page
      .locator('section[id^="popover-content-"]')
      .getByText('Uploaded attachments', { exact: true })
      .click()
    await page
      .locator('input[type="file"]')
      .setInputFiles(
        path.join(__dirname, '../data/sample-attachment-alternative.png'),
      )
    await expect(
      page.getByText('[Uploaded] sample-attachment-alternative.png'),
    ).toBeVisible()

    // why dispatchEvent is needed: https://github.com/opengovsg/plumber-e2e/pull/24#pullrequestreview-2132140441
    await sideDrawer.getByRole('button', { name: 'Check step...' }).click()
    await sideDrawer.getByRole('menuitem', { name: 'Myself' }).click()
    await expect(
      sideDrawer.locator(
        'div[data-test="variable-suggestion-item"]:has-text("Body")',
      ),
    ).toBeVisible({
      timeout: 10_000,
    })

    // Sanity check that email contains both the form attachment and uploaded attachment
    const checkStepEmails = await checkGmail({
      from: MAILSENDER,
      to: MAILBOX,
      includeAttachments: true,
    })

    const checkStepEmail = checkStepEmails.find((email) =>
      /End to End FormSG Trigger Submission/.exec(email.subject),
    )

    if (!checkStepEmail) {
      throw new Error('Could not find check step email')
    }

    if (!checkStepEmail.attachments || checkStepEmail.attachments.length < 2) {
      throw new Error('Expected 2 attachments in the check step email')
    }

    const checkStepAttachmentFilenames = checkStepEmail.attachments.map(
      (a) => a.filename,
    )

    expect(checkStepAttachmentFilenames).toContain('sample-attachment.png')
    expect(checkStepAttachmentFilenames).toContain(
      'sample-attachment-alternative.png',
    )

    await page.getByRole('button', { name: 'Publish' }).click()
    await expect(
      page.getByText('To edit this pipe, you need to unpublish it first'),
    ).toBeVisible()
  })

  test('Can handle new submission', async ({ browser }) => {
    const formPage = await browser.newPage({ baseURL: 'https://form.gov.sg' })
    formResponseId = await submitForm(
      formPage,
      'Actual short answer',
      'sample-attachment-alternative.png',
    )
    await formPage.close()

    const emails = await checkGmail({
      from: MAILSENDER,
      to: MAILBOX,
      includeAttachments: true,
    })

    const emailsWithSubmission = emails.filter((email) =>
      /End to End FormSG Trigger Submission/.exec(email.subject),
    )

    const firstEmail = emailsWithSubmission[0]

    if (!firstEmail) {
      throw new Error('Couldnt find email from FormSG Trigger Submission')
    }

    const emailFrom = firstEmail.from
    const emailSubject = firstEmail.subject
    const emailContent = firstEmail.body?.html

    if (!firstEmail.attachments || !firstEmail.attachments[0]) {
      throw new Error('No attachment found in the email')
    }

    const emailAttachmentName = firstEmail.attachments[0].filename
    expect(emailFrom).toBe(`End to End Test <${MAILSENDER}>`)
    expect(emailSubject).toBe(`${SUBJECT_PREFIX}${formResponseId}`)
    // Postman joins the checkbox answer array into one string.
    expect(emailContent).toBe(
      `<p style="margin:0px;">Short Answer: <span>Actual short answer</span> Checkbox: <span>${CHECKBOX_ANSWER}</span></p>`,
    )
    expect(emailAttachmentName).toBe('sample-attachment-alternative.png')
  })
})
