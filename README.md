# RGB Run sales

Staff sign in with a case-insensitive email and a case-sensitive password. An account can be an employee, manager or admin. The owner has a protected admin account.

## Staff workflows

- **Team → Invite by email** takes a full name, email address and role. The personalized invitation includes a single-use link that expires in 24 hours. Team shows the name and invited role while the invitation is pending and keeps them when the recipient sets a password. A successfully sent replacement invalidates the earlier link. An invitation grants no access until accepted.
- **Team → Add employee** takes a full name and email address for in-person setup. Share the temporary password privately and have the employee immediately replace it. Anyone who knows that password and the email can complete an unfinished setup. Prefer an individual email invitation when possible.
- **Team → Make manager**, **Make admin** or **Make employee** changes an active account’s role after confirmation and signs that person out. For an unaccepted invitation, confirm **Send new invitation** to replace the previous link with one for the new role. The Team list refreshes when you return to the tab. Admins cannot change themselves or the protected owner.
- **Team → Reset password** restores the temporary password for an employee and signs them out. Employees with a temporary password must set a personal password before promotion.
- **Inventory** lets managers and admins set an item's category (Snack or Drink), unit price and stock. Existing uncategorized products count as snacks. For drinks already in inventory, edit the existing item and select **Drink** to keep its ID, price and stock. Only add a new product if it is missing from inventory. The old fixed drink menu had no counts. Refresh after a conflicting change.
- **Sale** opens one checkout for snacks and drinks. Search by name or filter by category. Click a result or use the arrow keys and Enter. Change the quantity on an added item to sell more than one. A price override requires a reason for that item. Choose cash or card and record the sale. New ticket bookings happen on the separate booking site.
- **Today and History** show a mixed checkout as one transaction with both items. Past sales retain their recorded details, including old tickets and drinks. The server calculates the total in cents and saves the sale, stock changes, receipt and audit event in one transaction. If a response is lost, retry in the same form. Opening a new checkout starts a separate sale.
- **Activity** shows admins who signed in, read business data, changed accounts, edited inventory or recorded sales and bookings. Times display in Pacific time. No passwords or invitation links appear in the log.

## Schedule

The calendar runs Wednesday through Tuesday in Pacific time. Everyone can see staff names, filter to **My shifts** or **Open shifts**, and view their own punch times. Employees can select a future open shift and choose **I’ll work this shift**. The first successful claim assigns it. Managers and admins can change or remove assignments. Employees can transfer work by mutual agreement using a shift request.

- Use **New shift** or **+ Add** on a day. Choose a person or leave the shift open. An earlier end time means the next day. The calendar rejects missing or ambiguous daylight saving times.
- Use **Add dates** during creation or **Copy shift** on an existing shift to choose up to 31 dates. Each copy can be changed independently. If an assignment overlaps another shift, the whole batch is rejected.
- Each shift card shows **Actual** punch times. An amber **Late** label marks a first clock-in after the scheduled start. A red **Missing clock-out** label appears after the Pacific workday and scheduled end have both passed. A punch spanning midnight appears with the first overlapping shift near clock-in, including an early arrival. Unmatched punches appear on read-only **Unscheduled** cards on their start date. Clock-in rules and payroll totals use the time clock. Managers and admins see punch times and warnings for the team. Only admins can inspect device evidence and correct punches.
- Schedule changes and claims are recorded in **Activity**. Refresh after a concurrent change.

### Schedule emails

- Assign a shift to email the assignee. Creating or copying multiple dates sends one email per person with all the dates and hours in Pacific time. Changing hours sends the previous and new times. Reassigning notifies both people. Removing a shift notifies its previous assignee.
- Leave **Assign to** set to **Open shift** to announce upcoming openings to every employee account. **Email all employees** is on by default for new, copied and reopened shifts. Clear it to post quietly. Editing an existing opening leaves it off unless you choose to send another announcement. Managers and admins do not receive the employee broadcast.
- A successful claim emails the person who posted the opening. For older slots the app looks up the poster in Activity. An email link opens the schedule after sign-in. The schedule always has the latest availability.

### Coverage and trades

Employees select **Request a change** on their own upcoming shift. Choose **Find coverage** to hand off one shift, or **Trade shifts** and pick a shift belonging to the selected coworker. **Week of** can select a different week. The requester stays responsible until the coworker accepts. Only one outgoing request can be pending per offered shift.

**Requests** lists incoming and outgoing requests across all weeks. Only the selected employee can accept or decline. Only the sender can cancel. The other person receives an email at each step. Acceptance updates the schedule immediately. Starting, editing, removing or reassigning either shift makes a pending request unavailable. Overlapping assignments are checked again at acceptance. Simultaneous changes may require a refresh. Staff see coworker names without private contact details or punches.

### Delivery and recovery

The schedule change, Activity entry and queued notifications commit together in DynamoDB. A failed claim or stale request cannot produce an email. The 100-write transaction limit includes one write per email. If a large batch exceeds the limit, the entire update is rejected and can be split into smaller batches.

Deploy the backend first. CDK adds a scheduled Lambda that reads the mail queue every minute, processes up to 20 entries and uses the existing Amazon SES sender and app URL. Verify the SES sending limits and recipient restrictions before enabling live use. Each email has one recipient. A failed send is retried up to five attempts total. Check **Activity** for **Schedule email failed** to identify the recipient and notification type. Follow up directly if needed. A process failure after SES accepts a message but before queue cleanup can cause a repeated email. It cannot repeat a shift claim or transfer.

## Time clock

**My time** shows the current shift and totals for the selected Pacific date, workweek and two-week pay period. Select **Check location** at work, then **Clock in**. The browser asks for a fresh location again when you clock in. **Clock out** works anywhere, including with location permission disabled. Location tracking stops between punches.

- The site is [2439 Park Ave, Tustin, CA 92782](https://www.rgbrun.com/). The preview uses the [US Census address match](https://geocoding.geo.census.gov/geocoder/locations/onelineaddress?address=2439+Park+Ave%2C+Tustin%2C+CA+92782&benchmark=Public_AR_Current&format=json) at 33.699633, −117.828669. Confirm the pin on site before rollout. The browser and API require the reported distance plus accuracy to fit within one mile (1,609.344 m). Readings must be accurate to 200 m or better and at most 60 seconds old. Check device time, precise location permission and HTTPS if verification fails. Browser estimates cannot establish physical presence independently.
- **Team hours** lets admins see all staff, including people with zero hours. Select a name and **View details** to see the original punches, clock-in location, accuracy, distance, browser details and network IP observed by API Gateway. A shared network or proxy may show the same address for multiple devices. Browser-private LAN addresses are unavailable. Employees see only their own timecard without device evidence or correction notes.
- Managers and admins can select **Remind to clock out** on another person's open shift in **Schedule**, including unscheduled work. Admins can also send reminders from **Team hours**. Confirm the recipient and clock-in time before sending. The email opens **My time**. Sending or opening it leaves recorded hours unchanged.
- Supervisors share a 15-minute wait between reminders for the same open shift. The email worker checks the reminder ID before each attempt and skips obsolete reminders if the person clocks out or the punch changes. **Activity** records who queued each reminder and any final delivery failure.
- Admins can correct timestamps or supply a missed clock-out. A reason is required. Activity records the editor, previous and updated times and reason. Overlapping shifts, stale updates, reopening completed shifts and future times are rejected. A missed clock-in must be handled outside the app. Shift evidence stays in the sales table with the timecard. Agree on staff notice, access and retention before release.
- Choose a work date to see its day, week and two-week totals. Elapsed time is split at Pacific calendar boundaries, including daylight saving transitions. Open shifts count to the current time. Totals use stored milliseconds and display whole minutes. These are worked hours only. No automatic meal deductions, overtime calculations, payroll sync or ADP export are included.
- The **PayPeriodAnchor** parameter is the first day of a known two-week period. The preview uses Wednesday, December 9, 2026, giving December 9–15 and December 16–22 as its two weeks. Confirm this date against payroll before deployment. Set `PAY_PERIOD_ANCHOR` in local development to test another cycle.

## Deployment

Deploy the backend and frontend together. The previous frontend cannot make authenticated requests. Use the existing AWS account, region and stack so the API and `SalesTable` keep their identities. The CDK stack retains the table, adds expiry for temporary records and replaces the six previous Lambda handlers with one API handler. It requires these CloudFormation parameters.

| Parameter | Value |
| --- | --- |
| `EmployeeInitialPassword` | The agreed temporary employee password, passed as a private deployment input. This parameter has no source-controlled default. |
| `InviteFrom` | An email address verified for sending with Amazon SES in the deployment region. Ensure the account can deliver to the intended recipients. |
| `PayPeriodAnchor` | Pacific pay-period start date in YYYY-MM-DD format. Confirm the preview default before release. |
| `AppUrl` | The public HTTPS URL of the frontend including its base path and trailing slash, with no query or fragment. |

Use Node.js 22 and run `npm ci` in each project. In `rgb-sales-system-backend`, run `npm run build` and `npm run cdk -- synth`. Supply the parameters through the deployment environment when deploying the stack. The `RootBootstrapSecretArn` output identifies the generated first password in Secrets Manager for the protected owner. The backend checks the SHA-256 digest of the normalized owner email so the address stays out of this public repository. Sign in once and choose a private password. The bootstrap value cannot be used again after setup. Keep the owner's password in a password manager.

In `rgb-sales-system-frontend`, set `REACT_APP_API_URL` to the deployed API stage URL without its trailing slash. The default is the existing production stage. When serving under a path such as `/rgbrun/`, set `REACT_APP_BASE_PATH=/rgbrun` for the build. Run `npm run build` and publish the resulting `build` directory. It includes a GitHub Pages fallback for bookmarked routes. Use HTTPS.

Existing sales remain readable, with blank attribution for records created before staff sign-in. New bookings are filed under the event date. Old bookings retain their original keys and can still be found by booking date.

## Local verification

Start DynamoDB Local in the directory containing its JAR. The tests create isolated tables on loopback and mock email delivery and root password retrieval. No AWS account or live email is needed.

```sh
java -Djava.library.path=./DynamoDBLocal_lib -jar DynamoDBLocal.jar -inMemory -sharedDb -port 18123
```

After installing dependencies in both projects, run these commands from the repository root in another terminal.

```sh
export DYNAMODB_LOCAL_PORT=18123
cd rgb-sales-system-backend
npm run build
npm test -- --runInBand --coverage
npm run cdk -- synth --no-lookups
cd ../rgb-sales-system-frontend
CI=true npm test -- --runInBand --coverage
npm run build
npx playwright install chromium
npm run test:e2e
```

Without `DYNAMODB_LOCAL_PORT`, Jest skips the local database integration suites. Playwright requires the port and starts its own local frontend.
