/* GPL-2.0-or-later. Owned fixture population through libntfs-3g APIs. */
#include "config.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include "volume.h"
#include "dir.h"
#include "inode.h"
#include "attrib.h"
#include "unistr.h"
static ntfs_inode *create(ntfs_inode *parent,const char *name,int type){
 ntfschar n[256];int len=strlen(name);for(int i=0;i<len;i++)n[i]=(unsigned char)name[i];
 ntfs_inode *p=ntfs_create(parent,0,n,len,type);if(!p){perror(name);exit(2);}return p;
}
static void file(ntfs_inode *parent,const char *name,const void *data,int len){
 ntfs_inode *ni=create(parent,name,S_IFREG);ntfs_attr *a=ntfs_attr_open(ni,AT_DATA,AT_UNNAMED,0);
 if(!a||ntfs_attr_truncate(a,len)||ntfs_attr_pwrite(a,0,len,data)!=len){perror(name);exit(3);}
 ntfs_attr_close(a);if(ntfs_inode_close_in_dir(ni,parent)){perror("close");exit(4);}
}
int main(int argc,char **argv){
 if(argc!=2)return 1;ntfs_volume *v=ntfs_mount(argv[1],0);if(!v){perror("open");return 2;}
 ntfs_inode *root=ntfs_inode_open(v,5);if(!root)return 3;
 file(root,"tiny.txt","12345",5);
 unsigned char *large=malloc(2*1024*1024+37);for(int i=0;i<2*1024*1024+37;i++)large[i]=(i*7+19)%251;
 memcpy(large+4090,"MAILUO_4KN_SEARCH",17);memcpy(large+1048567,"MAILUO_4KN_SEARCH",17);
 file(root,"large.bin",large,2*1024*1024+37);free(large);
 file(root,"deleted.txt","Deleted resident 4Kn fixture",27);
 ntfs_inode *nested=create(root,"nested",S_IFDIR);ntfs_inode *deep=create(nested,"deep",S_IFDIR);
 file(deep,"inside.txt","NESTED_4KN_FILE",15);ntfs_inode_close_in_dir(deep,nested);ntfs_inode_close_in_dir(nested,root);
 for(int i=0;i<128;i++){char name[30],data[50];sprintf(name,"page-%03d.txt",i);sprintf(data,"4KN_PAGE_%03d",i);file(root,name,data,strlen(data));}
 ntfs_inode_close_in_dir(root,root);return ntfs_umount(v,0)!=0;
}
