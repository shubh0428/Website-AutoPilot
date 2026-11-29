# Google access for Cornelian: message to send

Copy everything between the lines and send it to whoever controls Cornelian's Google accounts.

---

Hello,

We are connecting Cornelian's website (cornelianinteriors.com) to our SEO and AI visibility tool. To read search and traffic numbers we use a Google "robot" account. It can only read what you share with it, you can remove it in one click at any time, and it never sees your Google password.

The robot's email is:

**autopilot-radar@project-2f898c8c-6d09-4c7e-b59.iam.gserviceaccount.com**

Please add it in these three places. Each takes about a minute.

**1. Google Search Console (needed): permission "Full"**

1. Open https://search.google.com/search-console and choose the cornelianinteriors.com property in the top left.
2. Press Settings (bottom of the left menu), then **Users and permissions**.
3. Press **Add user**, paste the email above, choose **Full**, and press Add.
   If the site is not in Search Console yet, press **Add property**, choose **Domain**, enter `cornelianinteriors.com`, and follow Google's DNS verification steps. Then do steps 2 and 3.

**2. Google Analytics 4 (needed for traffic numbers): role "Viewer"**

1. Open https://analytics.google.com, press Admin (the gear, bottom left), and choose the Cornelian property.
2. Under Property, press **Property access management**.
3. Press the blue **+**, then **Add users**, paste the email above, choose **Viewer**, untick "Notify new users by email", and press Add.

**3. Google Business Profile (optional, for review replies and posts): role "Manager"**

1. Open https://business.google.com and choose the Cornelian business.
2. Press the three dots, then **Business Profile settings**, then **People and access**.
3. Press **Add**, paste the email above, choose **Manager**, and press Invite.
   Our access to the Business Profile service is still waiting for approval from Google, so this one will start working later. Adding the manager now is still useful.

**Please send back these three things:**

1. **Search Console property**, exactly as shown in the property picker. Either a domain property like `sc-domain:cornelianinteriors.com`, or a URL property like `https://www.cornelianinteriors.com/`.
2. **GA4 Property ID**, a number such as 312345678. Find it under Admin, Property details, top right.
3. **Business Profile**: the business name and street address as shown in Business Profile, and the Profile ID if you can find it (Business Profile settings, Advanced settings). We look up the account and location numbers ourselves once Google approves access.

Thank you!

---

## Notes for us (not part of the message)

- The Search Console property string must match what Cornelian uses. A domain property starts with `sc-domain:`. A URL property is an exact address with the trailing slash, and `https://www.` and `https://` without www are different properties.
- Search Console "Full" is needed for sitemap resubmits and URL inspection. "Restricted" only reads.
- GA4 "Viewer" is enough for reports. Creating the "AI assistants" channel group (capability C06) needs "Editor" on the property, so Herald will say it could not create it until that role is granted. This is optional.
- The service account lives in Google Cloud project `project-2f898c8c-6d09-4c7e-b59` (project number 395640337943).
