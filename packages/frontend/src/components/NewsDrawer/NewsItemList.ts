import dedent from 'dedent'

import * as URLS from '@/config/urls'

import ForEachAnimation from './assets/For-EachGraphic.json'
import IfRepeatAnimation from './assets/If-Repeat.json'
import IfThenAnimation from './assets/If-ThenGraphic.json'
import type { NewsItemProps } from './NewsItem'
import { NEW_ENHANCEMENT_TAG, NEW_FEATURE_TAG } from './NewsItemTag'

const IF_THEN_EXTERNAL_LINK =
  'https://guide.plumber.gov.sg/user-guides/actions/toolbox'

export const NEWS_ITEM_LIST: NewsItemProps[] = [
  {
    date: '2026-12-30',
    tag: NEW_ENHANCEMENT_TAG,
    title: 'AI Builder can now edit your draft pipes',
    details: dedent`
      Open AI Builder and pick a pipe under **Continue a draft pipe**. Ask it to change step settings, or add and remove steps. Your changes save to the pipe.

      Only draft pipes show up. To change a published pipe, unpublish it first.
    `,
  },
  {
    date: '2026-09-22',
    tag: NEW_FEATURE_TAG,
    title: 'If-Then & For-Each upgrades',
    details: dedent`
      **If-then is now If, and For-each is now Repeat.**
      Both blocks now show what they are working on without opening them. If
      shows the condition its steps run under, and Repeat shows the list it
      repeats over.

      **If no longer has to be the last section of your pipe.**
      You can now add steps after an If. The condition only applies to steps
      inside the If, and steps after it always run. 
    `,
    multimedia: {
      animationData: IfRepeatAnimation,
    },
  },
  {
    date: '2026-09-18',
    tag: NEW_ENHANCEMENT_TAG,
    title: 'Ownself Gather - Upload attachments when updating a case',
    details: dedent`
      Update case can now add files to a case's attachment fields.

      * Map FormSG attachments into one or more Ownself Gather attachment fields.
      * Choose whether to add to existing files or replace them, per field.
      * The attachment inputs only appear when the case type has attachment fields.
    `,
    ldFlagKey: 'app_gathersg',
  },
  {
    date: '2026-09-14',
    tag: NEW_FEATURE_TAG,
    title: '📅 Compare or calculate dates with Formatter',
    details: dedent`
      Formatter's new **Compare or calculate dates** action lets you work with two dates in one step:

      * **Compare** — check if one date is before, after, or the same as another.
      * **Check gap** — see if two dates are within (or outside) a set amount of time from each other.
      * **Calculate** — find the difference between two dates, in the unit of your choice.
    `,
  },
  {
    date: '2026-09-11',
    tag: NEW_ENHANCEMENT_TAG,
    title: 'Ownself Gather - Dropdown, Checkbox and Radio Button fields',
    details: dedent`
      Create case and Update case now support Ownself Gather **Dropdown**, **Checkbox**, and **Radio Button** fields.

      * Map FormSG answers into these field types when creating or updating a case.
      * Checkbox fields accept FormSG checkbox variables.
      * Autofill sets the matching field type for you.
    `,
    ldFlagKey: 'app_gathersg',
  },
  {
    date: '2026-08-31',
    tag: NEW_FEATURE_TAG,
    title: '🤖 Introducing Pair actions',
    details: dedent`
      Pair brings AI into your pipe with two new actions.

      * **Process image** — Extract data from an image or PDF, like fields from a scanned form.
      * **Process text** — Summarise, categorise, or write text based on your own prompt.

      Read how to set it up [here](https://guide.plumber.gov.sg/user-guides/actions/pair).
    `,
    multimedia: {
      url: 'https://file.go.gov.sg/plumber-x-pair.png',
    },
  },
  {
    date: '2026-07-21',
    tag: NEW_ENHANCEMENT_TAG,
    title: 'OR conditions for If-then and Only continue if',
    details: dedent`
      You can now combine conditions with OR in your If-then and Only continue if actions — the action runs if any condition is met, not just when all of them are (AND).
    `,
    multimedia: {
      url: 'https://file.go.gov.sg/or-condition.png',
    },
  },
  {
    date: '2026-07-21',
    tag: NEW_ENHANCEMENT_TAG,
    title: `We've made Postman integration a lil' better`,
    details: dedent`
      **More file attachment types**
      Send more attachment types with your emails, including .zip, .svg, .ics and more. Not all file types are supported — see the full list [here](https://guide.plumber.gov.sg/user-guides/actions/email-by-postman#invalid-attachment).

      **Bigger attachment size**
      Attachments can now total up to 20MB per email.
    `,
  },
  {
    date: '2026-06-24',
    tag: NEW_ENHANCEMENT_TAG,
    title: 'Send test emails to yourself first',
    details: dedent`
      Now you can send Postman's test email to your own inbox instead of the listed recipients. Preview exactly how it looks before sending the real thing.
    `,
    multimedia: {
      url: 'https://file.go.gov.sg/plumber-postman-email-new-test-methods.png',
    },
  },
  {
    date: '2026-06-18',
    tag: NEW_ENHANCEMENT_TAG,
    title: 'M365 Excel - Multi-condition lookup',
    details: dedent`
      Find or update Excel rows using up to 3 AND-combined lookup conditions — available for Find table row, Find multiple table rows, and Update table row actions. [Learn more](https://guide.plumber.gov.sg/user-guides/actions/m365-excel-.gov.sg-agencies-only)
    `,
    multimedia: {
      url: 'https://file.go.gov.sg/plumber-excel-multiple-lookup-conditions.png',
    },
  },
  {
    date: '2026-06-09',
    tag: NEW_ENHANCEMENT_TAG,
    title: '🔎 Preview your Postman emails before sending',
    details: dedent`
      Use the preview button in the email editor to see how your email will look across Outlook, Gmail and other providers without having to check step.
    `,
    multimedia: {
      url: 'https://file.go.gov.sg/plumber-email-preview.png',
    },
  },
  {
    date: '2026-05-05',
    tag: NEW_ENHANCEMENT_TAG,
    title: '📊 Display table data in your Postman emails',
    details: dedent`
      You can now insert table variable data from FormSG, Tiles, or M365 Excel directly into your Postman email body as a formatted HTML table. Select which columns to include and preview the table before sending.
    `,
    multimedia: {
      url: 'https://file.go.gov.sg/plumber-show-multiple-rows.png',
    },
  },
  {
    date: '2026-04-02',
    tag: NEW_FEATURE_TAG,
    title: '🤖 Introducing AI Builder: Go from Idea to Pipe, instantly',
    details: dedent`
      Not sure where to start? Describe your workflow in plain English and AI Builder generates a pipe structure for you, a ready-to-configure starting point so you're never staring at a blank slate.

      Try it out and [share your feedback](https://go.gov.sg/plumber-ai-builder-feedback)! Your input will directly shape how we improve it.
    `,
    multimedia: {
      url: 'https://file.go.gov.sg/plumber-new-build-with-ai.png',
    },
    ldFlagKey: 'ai-builder-whats-new-flag',
  },
  {
    date: '2026-04-02',
    tag: NEW_FEATURE_TAG,
    title: 'Automate your approval workflows with MRF!',
    details: dedent`
      You can now connect a FormSG Multi-Respondent Form (MRF) to your pipe and automate what happens next. Set up different actions for when a response is approved, rejected, or submitted. Read how to set it up [here](https://guide.plumber.gov.sg/user-guides/start-the-workflow/formsg-multi-respondent-form-integration).
    `,
    multimedia: {
      url: 'https://file.go.gov.sg/plumber-new-mrf.png',
    },
    ldFlagKey: 'allow-mrf-form',
  },
  {
    date: '2026-04-02',
    tag: NEW_FEATURE_TAG,
    title: 'Introducing the Ownself Gather integration',
    details: dedent`
      Plumber now connects with Ownself Gather. Retrieve case details, create new cases, trigger a pipe when a case is created or updated and more!
    `,
    multimedia: {
      url: 'https://file.go.gov.sg/plumber-new-ownself-gather.png',
    },
    ldFlagKey: 'app_gathersg',
  },
  {
    date: '2026-03-12',
    tag: NEW_ENHANCEMENT_TAG,
    title: 'Tiles - Password protection 🔒',
    details: dedent`
      We've added password protection for shareable table links. You can now set a password when sharing a table link, adding an extra layer of security.
    `,
    multimedia: {
      url: 'https://file.go.gov.sg/plumber-tiles-pw-whats-new.png',
    },
  },
  {
    date: '2025-11-26',
    tag: NEW_FEATURE_TAG,
    title: 'Collaborators — add editors and viewers to your pipes',
    details: dedent`
      With collaborators, you can add editors or viewers to help build or troubleshoot your pipe. Read more about permissions and set up [here](https://guide.plumber.gov.sg/user-guides/pipe-settings#collaborators).
    `,
    multimedia: {
      url: 'https://file.go.gov.sg/plumber-collaborators-whats-new.png',
    },
  },
  {
    date: '2025-09-22',
    tag: NEW_FEATURE_TAG,
    title: `For each item — automate reminders for events, tasks and more!`,
    details: dedent`
      This action is used to repeat actions on multiple items at a time. Items can be rows in your tiles table/M365 tables or FormSG checkboxes/table rows. Example use case shown below: Send individualised emails to a list of event attendees to remind them about an upcoming event.

      Get started instantly:
        * Try our **Schedule reminders to a list of emails** template
        * Read our [guide](https://guide.plumber.gov.sg/user-guides/actions/for-each-item-coming-soon)
    `,
    multimedia: {
      animationData: ForEachAnimation,
    },
  },
  {
    date: '2025-06-25',
    tag: NEW_ENHANCEMENT_TAG,
    title: `We've made FormSG integration a lil' better`,
    details: dedent`
      👓 **Clearer variable names**
      FormSG variables now reflect the actual question text, making them easier to recognise at a glance.

      🧹 **Less clutter, fewer mistakes**
      Question text variables are now hidden by default to reduce visual noise and prevent accidental clicks.

      🔄 **Easier data switching**
      You can now toggle between your last test submission data and mock data when checking step — especially handy if you’ve recently updated your FormSG fields.
    `,
  },
  {
    date: '2025-03-17',
    tag: NEW_ENHANCEMENT_TAG,
    title: 'Improvements we made',
    details: dedent`
      ⚒️ Tiles - you can now choose how to update numbers in Tiles: set as, add by, or subtract by.

      📩 Postman - you can now upload and send your own attachments using the Email by Postman action. Check out the supported file types [here](https://postman-v1.guides.gov.sg/email-api-guide/programmatic-email-api/send-email-api/attachments#list-of-supported-attachment-file-types).
    `,
  },
  {
    date: '2024-11-27',
    tag: NEW_ENHANCEMENT_TAG,
    title: 'Dynamic headers in Custom API',
    details: dedent`
      Variables from previous steps can now be used as headers in the Custom API action. Those set in connections will still take priority.
    `,
  },
  {
    date: '2024-11-27',
    tag: NEW_ENHANCEMENT_TAG,
    title: 'Toolbox date comparisons',
    details: dedent`
      Toolbox actions now support date comparisons. Check out the [guide](https://guide.plumber.gov.sg/user-guides/actions/toolbox#supported-comparisons-for-data-types) for more details.
    `,
  },
  {
    date: '2024-10-23',
    tag: NEW_ENHANCEMENT_TAG,
    title: `Tile transfer`,
    details: dedent`
      You can now transfer ownership of **tiles** to other users. Editors can now also connect tiles to their pipes.
    `,
  },
  {
    date: '2024-10-04',
    tag: NEW_FEATURE_TAG,
    title: 'Save time building workflows with Templates!',
    details: `Each template comes with pre-selected steps and content set up for you. Use them as starting points or to get inspired by what others are creating. We are continuously working on adding more relevant templates to speed up workflow building. If you need a template, put in a request [here](${URLS.TEMPLATES_FORM_LINK})!`,
    multimedia: {
      url: 'https://file.go.gov.sg/plumber-templates-whats-new.png',
    },
  },
  {
    date: '2024-09-06',
    tag: NEW_ENHANCEMENT_TAG,
    title: `Improved step testing`,
    details: dedent`
      🧪 **Test Step** and **Test again** now test only the specific step. Previously, all prior steps were run. We've updated this behaviour so that only the specific step will be run during testing.
    `,
  },
  {
    date: '2024-08-02',
    tag: NEW_ENHANCEMENT_TAG,
    title: `Improvements we made`,
    details: dedent`
      ⚒️ Create a tile when you create your pipe - You can now create new tiles and add new columns directly when setting up your create row step.

      ✔ Simplified checkbox responses for FormSG - Checkbox responses are now combined into one variable, options are displayed and separated by commas. This makes checkbox variables less cluttered and checkbox data easier to use in your subsequent steps.
    `,
  },
  {
    date: '2024-06-24',
    tag: NEW_FEATURE_TAG,
    title: `New integration - M365 Excel`,
    details: `We heard you! Now you can create, find and update rows in your Excel spreadsheets! This integration is only available for public officers who have access to SG Government Sharepoint. Read [our guide](https://guide.plumber.gov.sg/user-guides/actions/m365-excel) on how to set this up!`,
    multimedia: {
      url: 'https://file.go.gov.sg/plumber-m365-whats-new.png',
    },
  },
  {
    date: '2024-05-09',
    tag: NEW_ENHANCEMENT_TAG,
    title: `Improvements we made`,
    details: dedent`
      ⚙️ Pipe settings — transfer pipes and customise the frequency of error notifications. You can find this in each pipe.

      🧪 FormSG mock data — we’ve also improved one-click testing to check if your step is working correctly, without needing to submit a form.

      ❓ If empty (for toolbox actions) — we now check for empty data values and prevent errors.
    `,
  },
  {
    date: '2024-04-23',
    tag: NEW_FEATURE_TAG,
    title: 'Introducing Tiles!',
    details:
      'Tiles is a simple database to view, store and automate your data! With Tiles, you can seamlessly integrate your data without the hassle of connection setups, and also consolidate all your data and pipes in one platform.',
    multimedia: {
      url: 'https://file.go.gov.sg/tiles-whats-new.png',
    },
  },
  {
    date: '2024-04-23',
    tag: NEW_FEATURE_TAG,
    title: 'New action - Formatter',
    details: dedent`
      Struggling with date formats or needing to schedule reminders based on form submissions? Meet Formatter!

      Simplify data handling by formatting, manipulating, and converting it to your liking. Whether it's beautifying dates or performing time calculations, Formatter's got you covered. Stay tuned for even more features by Formatter!
    `,
    multimedia: {
      url: 'https://file.go.gov.sg/formatter-whats-new.png',
    },
  },
  {
    date: '2024-03-27',
    tag: NEW_FEATURE_TAG,
    title: 'LetterSG integration',
    details: dedent`
    You can now integrate LetterSG into your pipes! LetterSG allows you to send personalised e-letters to members of public for use cases such as sending fine letters, notices and certificates. Onboard your templates with the LetterSG team [here](https://go.gov.sg/lettersg-onboarding) and learn how to start using this in your workflow!
    `,
    multimedia: {
      url: 'https://file.go.gov.sg/letters-graphic.png',
    },
  },
  {
    date: '2023-11-30',
    tag: NEW_FEATURE_TAG,
    title: 'Rich text editor for email body',
    details: dedent`
      * Email body can now be formatted easily with our brand new rich-text editor with elements like table, list, headings and images.
      * There might be some backward compatbility issues if you are editing old pipes that use raw HTML. Keep a look out for our emails for more details.
    `,
  },
  {
    date: '2023-11-23',
    tag: NEW_FEATURE_TAG,
    title: 'Email attachments for Postman action',
    details: dedent`
      * Email attachments are now supported.
      * Checkout the supported file types [here](https://postman-v1.guides.gov.sg/email-api-guide/programmatic-email-api/send-email-api/attachments#list-of-supported-attachment-file-types).
    `,
    multimedia: {
      url: 'https://file.go.gov.sg/clipplumber.png',
    },
  },
  {
    date: '2023-10-18',
    tag: NEW_FEATURE_TAG,
    title: `Introducing If-then!`,
    details: dedent`
      **If-then** uses branching logic to perform actions when certain conditions are met! Look for this feature under Toolbox when you add an action! Read [our guide](${IF_THEN_EXTERNAL_LINK}) to understand how to use this feature to do more with your pipes!
    `,
    multimedia: {
      animationData: IfThenAnimation,
    },
  },
  {
    date: '2023-10-16',
    tag: NEW_ENHANCEMENT_TAG,
    title: 'Plumber default email credentials for Postman action',
    multimedia: {
      url: 'https://file.go.gov.sg/plumber-x-postman-small.png',
    },
    details: dedent`
      * Postman credentials are not required for sending email action anymore
      * All future emails will be sent from donotreply@plumber.gov.sg
    `,
  },
  {
    date: '2023-10-11',
    tag: NEW_FEATURE_TAG,
    title: `Introducing Toolbox`,
    details: dedent`
      Toolbox is a new app that you can find when you add an action. This will contain built in tools that can enhance your workflows! Logic has been moved into Toolbox and renamed to **Only continue if**. Stay tuned for the release of our new feature **If-then** in the coming weeks!
    `,
  },
  {
    date: '2023-10-11',
    tag: NEW_ENHANCEMENT_TAG,
    title: `Enhancements this week!`,
    details: dedent`
      * Email notifications for pipe failures
          * Sent on the first failed execution for a pipe
          * You will only receive a maximum of 1 per day per pipe


      * Variable values are now displayed
          * Values will now be shown in the pill together with the variable name
    `,
  },
  {
    date: '2023-08-30',
    tag: NEW_FEATURE_TAG,
    title: `What's new on Plumber`,
    details: dedent`
      Stay updated on new features, bug fixes and enhancements through this drawer.

      The Plumber team has been working hard to release some new features and improvements to your overall user experience so keep a look out for these!
    `,
  },
  {
    date: '2023-08-30',
    tag: NEW_ENHANCEMENT_TAG,
    title: `Automatic FormSG webhook configuration`,
    details: dedent`
      * Webhook URL is automatically set when you connect your form.
      * Save the hassle of navigating through FormSG.
    `,
  },
]
