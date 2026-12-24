# rupee.woff2

The rupee sign (U+20B9) out of [Inter](https://github.com/rsms/inter), in every weight, and nothing else. `../fonts.ts` puts it in front of the other fonts, so a page with a price on it does not fetch Inter's 83 KB of extra letters for one sign.

Made with fontTools from the file `next/font` serves for Inter's `latin-ext` range:

```sh
pyftsubset inter-latin-ext.woff2 --unicodes=U+20B9 --flavor=woff2 \
  --layout-features='' --no-hinting --name-IDs=0,1,2,13,14 --output-file=rupee.woff2
```

Inter is Copyright 2016 The Inter Project Authors and licensed under the [SIL Open Font License 1.1](https://openfontlicense.org), which also covers this part of it.
