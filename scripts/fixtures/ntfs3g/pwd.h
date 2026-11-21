struct passwd {char *pw_name; unsigned int pw_uid,pw_gid;};
struct passwd *getpwnam(const char*);
struct passwd *getpwuid(unsigned int);
