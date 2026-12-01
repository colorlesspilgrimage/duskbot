# dusk.bot website

Build the site from the repository root with Node 22 or newer and a Python virtual environment.

```sh
python3 -m venv /tmp/dusk-site-python
/tmp/dusk-site-python/bin/pip install -r apps/site/requirements-art.txt
/tmp/dusk-site-python/bin/python -m playwright install chromium --only-shell
DUSK_SITE_PYTHON=/tmp/dusk-site-python/bin/python npm --prefix apps/site run build
```

The build renders the artwork, pages, and sitemaps into `public/landing`. Preview with
`npm --prefix apps/site run preview`. The website CI workflow also publishes the built
`public/landing` directory as the `dusk-site` artifact. Extract its contents into
`apps/site/public/landing` to preview that build.

After building, run `npm --prefix apps/site test`, `node apps/site/check-links.mjs`, and
`node apps/site/check-index.mjs`.
For a content-only SEO check, run `node apps/site/seo/check.mjs` before rendering artwork.

Deploy with `bash apps/site/deploy.sh landing` or `bash apps/site/deploy.sh preview`. Set
`DUSK_SITE_PYTHON` to the same Python executable in the deploy and daily SEO job environments.
The daily job commits its release and sitemap date ledgers. The build regenerates the publishable
files from those ledgers and the site sources.
