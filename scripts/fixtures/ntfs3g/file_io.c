/* Owned regular-file test adapter; GPL-2.0-or-later, same as NtfsProgs. */
#include "config.h"
#include <stdio.h>
#include <sys/stat.h>
#include <fcntl.h>
#include <errno.h>
#include <io.h>
#include "device.h"
static int op_open(struct ntfs_device *d, int flags) {
 FILE *f=fopen(d->d_name,flags==O_RDONLY?"rb":"r+b"); if(!f)return -1;
 struct stat st; if(fstat(fileno(f),&st)||!S_ISREG(st.st_mode)){fclose(f);errno=EINVAL;return -1;}
 d->d_private=f;NDevSetOpen(d);if(flags==O_RDONLY)NDevSetReadOnly(d);return 0;
}
static int op_close(struct ntfs_device*d){int r=fclose(d->d_private);d->d_private=NULL;NDevClearOpen(d);return r;}
static s64 op_seek(struct ntfs_device*d,s64 off,int whence){if(_fseeki64(d->d_private,off,whence))return -1;return _ftelli64(d->d_private);}
static s64 op_read(struct ntfs_device*d,void*b,s64 n){size_t r=fread(b,1,n,d->d_private);return ferror(d->d_private)?-1:(s64)r;}
static s64 op_write(struct ntfs_device*d,const void*b,s64 n){size_t r=fwrite(b,1,n,d->d_private);NDevSetDirty(d);return ferror(d->d_private)?-1:(s64)r;}
static s64 op_pread(struct ntfs_device*d,void*b,s64 n,s64 off){if(op_seek(d,off,SEEK_SET)<0)return -1;return op_read(d,b,n);}
static s64 op_pwrite(struct ntfs_device*d,const void*b,s64 n,s64 off){if(op_seek(d,off,SEEK_SET)<0)return -1;return op_write(d,b,n);}
static int op_sync(struct ntfs_device*d){return fflush(d->d_private);}
static int op_stat(struct ntfs_device*d,struct stat*b){return fstat(fileno((FILE*)d->d_private),b);}
static int op_ioctl(struct ntfs_device*d,int r,void*a){errno=ENOTTY;return -1;}
struct ntfs_device_operations ntfs_device_default_io_ops={op_open,op_close,op_seek,op_read,op_write,op_pread,op_pwrite,op_sync,op_stat,op_ioctl};
