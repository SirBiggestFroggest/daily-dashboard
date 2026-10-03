// Every file in this folder is a project page at /projects/<file name>/.
export default {
  layout: "layouts/project.njk",
  permalink: (data) => (data.hidden && process.env.SHOW_DRAFTS !== "1" ? false : `/projects/${data.page.fileSlug}/`),
};
