# RGB Run sales

Staff sign in with a case-insensitive email and a case-sensitive password. An account can be an employee, manager or admin. The owner has a protected admin account.

## Staff workflows

- **Team → Invite by email** takes a full name, email address and role. The personalized invitation includes a single-use link that expires in 24 hours. Team shows the name and invited role while the invitation is pending and keeps them when the recipient sets a password. A successfully sent replacement invalidates the earlier link. An invitation grants no access until accepted.
- **Team → Add employee** takes a full name and email address for in-person setup. Share the temporary password privately and have the employee immediately replace it. Anyone who knows that password and the email can complete an unfinished setup. Prefer an individual email invitation when possible.
- **Team → Make manager**, **Make admin** or **Make employee** changes an active account’s role after confirmation and signs that person out. For an unaccepted invitation, confirm **Send new invitation** to replace the previous link with one for the new role. The Team list refreshes when you return to the tab. Admins cannot change themselves or the protected owner.
- **Team → Reset password** restores the temporary password for an employee and signs them out. Employees with a temporary password must set a personal password before promotion.
- **Inventory** lets managers and admins add snacks, set counts and unit prices, and remove products. Refresh after a conflicting change. Past sales keep a snapshot of the products and prices.
- **Sale → Snacks** lets staff add multiple snacks and choose quantities. A changed unit price requires a reason for that line. The server calculates the total in cents and saves the sale, stock changes, receipt and audit event in one transaction. If a response is lost, retry in the same form. Opening a new checkout starts a separate sale.
- **Activity** shows admins who signed in, read business data, changed accounts, edited inventory or recorded sales and bookings. Times display in Pacific time. No passwords or invitation links appear in the log.

## Schedule

The calendar runs Wednesday through Tuesday in Pacific time. Everyone can see staff names, filter to **My shifts** or **Open shifts**, and view their own punch times. Employees can select a future open shift and choose **I’ll work this shift**. The first successful claim assigns it. Only managers and admins can change or remove an assignment.

- Use **New shift** or **+ Add** on a day. Choose a person or leave the shift open. An earlier end time means the next day. The calendar rejects missing or ambiguous daylight saving times.
- Use **Add dates** during creation or **Copy shift** on an existing shift to choose up to 31 dates. Each copy can be changed independently. If an assignment overlaps another shift, the whole batch is rejected.
- Each shift card shows **Actual** punch times. An amber **Late** label marks a first clock-in after the scheduled start. A red **Missing clock-out** label appears after the Pacific workday and scheduled end have both passed. A punch spanning midnight appears with the first overlapping shift near clock-in, including an early arrival. Unmatched punches appear on read-only **Unscheduled** cards on their start date. Clock-in rules and payroll totals use the time clock. Managers and admins see punch times and warnings for the team. Only admins can inspect device evidence and correct punches.
- Schedule changes and claims are recorded in **Activity**. Refresh after a concurrent change.

## Time clock

**My time** shows the current shift and totals for the selected Pacific date, workweek and two-week pay period. Select **Check location** at work, then **Clock in**. The browser asks for a fresh location again when you clock in. **Clock out** works anywhere, including with location permission disabled. Location tracking stops between punches.

- The site is [2439 Park Ave, Tustin, CA 92782](https://www.rgbrun.com/). The preview uses the [US Census address match](https://geocoding.geo.census.gov/geocoder/locations/onelineaddress?address=2439+Park+Ave%2C+Tustin%2C+CA+92782&benchmark=Public_AR_Current&format=json) at 33.699633, −117.828669. Confirm the pin on site before rollout. The browser and API require the reported distance plus accuracy to fit within one mile (1,609.344 m). Readings must be accurate to 200 m or better and at most 60 seconds old. Check device time, precise location permission and HTTPS if verification fails. Browser estimates cannot establish physical presence independently.
- **Team hours** lets admins see all staff, including people with zero hours. Select a name and **View details** to see the original punches, clock-in location, accuracy, distance, browser details and network IP observed by API Gateway. A shared network or proxy may show the same address for multiple devices. Browser-private LAN addresses are unavailable. Employees see only their own timecard without device evidence or correction notes.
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
