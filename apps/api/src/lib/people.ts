/** SQL for the address of a picture, null when there is none. */
export const imagePath = (column: string) => `'/api/public/images/' || ${column}::text`;

/** SQL that makes a `UserSummary` of a `users` row. */
export const userSummary = (u: string) =>
  `json_build_object('id', ${u}.id, 'name', ${u}.name, 'username', ${u}.username, 'email', ${u}.email, 'image', ${imagePath(`${u}.image_id`)})`;
